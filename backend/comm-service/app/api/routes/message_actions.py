"""What a participant can do to a message or a thread beyond sending.

Parent BUG-062 (open an attachment), BUG-064 (edit or delete your own message
within 15 minutes, enforced here, not only by the screen), BUG-063 and BUG-068
(archive, mute, mark as unread, each participant for themselves), and BUG-063
again: delete a whole chat for yourself (app.message_clears).

Every endpoint starts from the conversation and its two participants, the same
check as reading the thread (messages._load_conversation's rule).
"""

from __future__ import annotations

import asyncio
import base64
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError
from skolar_common.rbac import Permission, Principal
from skolar_common.storage import read_stored
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app import message_clears, presence
from app.api.deps import get_tenant_db, require
from app.message_view import edit_problem, message_out, side
from app.models import Message, Notification
from app.repositories import ConversationRepository, MessageRepository
from app.schemas import ConversationPrefs, MessageEdit, MessageOut, Ok

_msg = require(Permission.COMM_MESSAGE)

router = APIRouter(prefix="/api/comm", tags=["messages"], dependencies=[Depends(presence.touching(_msg))])


async def _message_and_conversation(db: AsyncSession, message_id: str, user_id):
    msg = await MessageRepository(db).get(message_id)
    if msg is None:
        raise NotFoundError("Message not found")
    conv = await ConversationRepository(db).get(msg.conversation_id)
    if conv is None or str(user_id) not in (str(conv.participant_a), str(conv.participant_b)):
        raise ForbiddenError("Not a participant in this conversation")
    return msg, conv


@router.patch("/messages/{message_id}", response_model=MessageOut)
async def edit_message(
    message_id: str,
    body: MessageEdit,
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    msg, _conv = await _message_and_conversation(db, message_id, principal.user_id)
    why = edit_problem(msg, principal.user_id)
    if why:
        raise AppError(why)
    text = body.body.strip()
    if not text:
        raise AppError("A message cannot be empty. Delete it instead.")
    if text != msg.body:
        msg = await MessageRepository(db).update(msg, body=text, edited_at=datetime.now(UTC))
    return message_out(msg)


@router.delete("/messages/{message_id}", response_model=MessageOut)
async def delete_message(
    message_id: str,
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    """Takes the message back: its text and files are cleared, and both sides
    see "Message deleted" in its place."""
    msg, _conv = await _message_and_conversation(db, message_id, principal.user_id)
    why = edit_problem(msg, principal.user_id)
    if why:
        raise AppError(why)
    msg = await MessageRepository(db).update(msg, body="", attachments=[], deleted_at=datetime.now(UTC))
    return message_out(msg)


@router.get("/messages/{message_id}/attachments/{index}")
async def get_attachment(
    message_id: str,
    index: int,
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """One file sent with a message, for the two people in the conversation."""
    msg, _conv = await _message_and_conversation(db, message_id, principal.user_id)
    files = msg.attachments or []
    if msg.deleted_at is not None or index < 0 or index >= len(files):
        raise NotFoundError("Attachment not found")
    a = files[index]
    try:
        data = await asyncio.to_thread(read_stored, str(a.get("ref") or ""), school_id=str(msg.school_id))
    except Exception as e:  # noqa: BLE001 - storage unreachable or the file is gone
        raise NotFoundError("This file could not be found.") from e
    return {"file_name": a.get("name") or "file", "content_type": a.get("type") or "application/octet-stream",
            "data_b64": base64.b64encode(data).decode()}


@router.patch("/conversations/{conversation_id}/prefs", response_model=Ok)
async def set_prefs(
    conversation_id: str,
    body: ConversationPrefs,
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    """Archive, mute, mark unread or block a thread, for the caller only: the
    other person's flags do not change. Blocking (migration 0013) stops anyone
    sending in the thread until the caller unblocks — see message_view.send_problem."""
    conv = await ConversationRepository(db).get(conversation_id)
    if conv is None:
        raise NotFoundError("Conversation not found")
    if str(principal.user_id) not in (str(conv.participant_a), str(conv.participant_b)):
        raise ForbiddenError("Not a participant in this conversation")
    s = side(conv, principal.user_id)
    changes = {f"{k}_{s}": v for k, v in (("archived", body.archived), ("muted", body.muted), ("unread", body.unread),
                                          ("blocked", body.blocked))
               if v is not None}
    if changes:
        await ConversationRepository(db).update(conv, **changes)
    return Ok()


@router.delete("/conversations/{conversation_id}", response_model=Ok)
async def delete_chat(
    conversation_id: str,
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    """Delete this chat for the caller only (Parent BUG-063).

    The history goes from the caller's view and the thread from their list; the
    other person's copy is untouched. A new message brings the thread back with
    only what follows. Nothing is deleted from the database, so a school that
    has to produce a conversation still can.
    """
    conv = await ConversationRepository(db).get(conversation_id)
    if conv is None:
        raise NotFoundError("Conversation not found")
    if str(principal.user_id) not in (str(conv.participant_a), str(conv.participant_b)):
        raise ForbiddenError("Not a participant in this conversation")
    newest = await db.scalar(select(func.max(Message.created_at)).where(Message.conversation_id == conv.id))
    await message_clears.save(
        db, principal.user_id, conv.id, message_clears.entry_for(newest, conv.last_message_at, hidden=True),
    )
    s = side(conv, principal.user_id)
    if getattr(conv, f"unread_{s}", False):
        await ConversationRepository(db).update(conv, **{f"unread_{s}": False})
    # The bell would otherwise keep counting messages from a chat that is gone.
    await db.execute(
        update(Notification)
        .where(
            Notification.user_id == uuid.UUID(str(principal.user_id)),
            Notification.kind == "message",
            Notification.reference_id == conv.id,
            Notification.read_at.is_(None),
        )
        .values(read_at=datetime.now(UTC))
    )
    return Ok()
