"""Direct messages — 1:1 conversations, with unread tracking + notifications."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query
from skolar_common.exceptions import ForbiddenError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from skolar_common.storage import store_upload
from sqlalchemy import and_, func, not_, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app import message_clears, presence
from app.api.deps import active_school_id, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.message_view import i_blocked, message_out, other_side, preview, send_problem, side
from app.models import Conversation, Message, Notification
from app.repositories import (
    ConversationRepository,
    MessageRepository,
    NotificationRepository,
)
from app.schemas import (
    ATTACHMENT_MAX_BYTES,
    ConversationOut,
    ConversationStart,
    MessageCreate,
    MessageOut,
    Ok,
    UnreadCount,
)

_msg = require(Permission.COMM_MESSAGE)

# Every call here says the caller is on Skolar now: "Online" / "Last seen" on
# the other end of their threads (Teacher BUG-022).
router = APIRouter(prefix="/api/comm", tags=["messages"], dependencies=[Depends(presence.touching(_msg))])


def _uuid(v) -> uuid.UUID | None:
    try:
        return v if isinstance(v, uuid.UUID) else uuid.UUID(str(v))
    except ValueError:
        return None


def _cleared_messages(clears: dict[str, dict]):
    """A clause that leaves out the messages the caller deleted with a chat."""
    parts = []
    for cid, entry in clears.items():
        cut, conv = message_clears.cutoff(entry), _uuid(cid)
        if cut is not None and conv is not None:
            parts.append(not_(and_(Message.conversation_id == conv, Message.created_at <= cut)))
    return and_(*parts) if parts else None


def _pair(a: str, b: str) -> tuple[str, str]:
    """Canonical (sorted) participant pair so a conversation is unique per pair."""
    return (a, b) if a <= b else (b, a)


async def _load_conversation(db: AsyncSession, conv_id: str, user_id: str) -> Conversation:
    conv = await ConversationRepository(db).get(conv_id)
    if conv is None:
        raise NotFoundError("Conversation not found")
    if user_id not in (str(conv.participant_a), str(conv.participant_b)):
        raise ForbiddenError("Not a participant in this conversation")
    return conv


async def _names_for(db: AsyncSession, user_ids: set[str]) -> dict[str, tuple[str, str]]:
    """Name and role for people the caller already shares a thread with.

    Deliberately NOT ``_contacts_for``: that list is who you may *start* a
    conversation with, and it is the authorisation rule for doing so, so a
    teacher's excludes students on purpose. Naming is a different question —
    once a thread exists, both ends can see who is in it — and answering it
    from the contact list is what left a student writing to their teacher
    labelled "School member" (COM-091).

    Scoped by RLS to the caller's school, and only ever called with ids taken
    from the caller's own conversations, so it cannot be used to put a name to
    anybody else.
    """
    if not user_ids:
        return {}
    ids = list(user_ids)
    out: dict[str, tuple[str, str]] = {}
    for sql, role in (
        ("SELECT user_id::text uid, first_name, last_name, designation role FROM staff "
         "WHERE user_id = ANY(:ids)", None),
        ("SELECT user_id::text uid, first_name, last_name, 'Parent' role FROM guardians "
         "WHERE user_id = ANY(:ids)", "Parent"),
        ("SELECT user_id::text uid, first_name, last_name, 'Student' role FROM students "
         "WHERE user_id = ANY(:ids)", "Student"),
    ):
        for r in (await db.execute(text(sql), {"ids": ids})).all():
            if not r.uid or r.uid in out:
                continue
            name = f"{r.first_name} {r.last_name or ''}".strip()
            out[r.uid] = (name or "(unnamed)", (r.role or role or "").strip())
    return out


@router.get("/contacts")
async def message_contacts(
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """People the caller can start a conversation with, name-resolved.

    Conversations only store participant user_ids, so the UI needs this to both
    pick a recipient AND label existing threads. Scoped by RLS to the school:
    staff (teachers/principal) can message parents + other staff; parents and
    students can message staff only.

    This is also the authorisation rule for starting one — see
    ``start_conversation``. It used to be a UI convention and nothing more.
    """
    contacts = await _contacts_for(principal, db)
    seen = await presence.last_seen(c["user_id"] for c in contacts)
    for c in contacts:
        when = seen.get(c["user_id"])
        c["last_seen"] = when.isoformat() if when else None
    return contacts


async def _contacts_for(principal: Principal, db: AsyncSession) -> list[dict]:
    me = str(principal.user_id)
    is_parent = (await db.execute(
        text("SELECT 1 FROM guardians WHERE user_id = :u LIMIT 1"), {"u": me})).first() is not None
    is_student = (await db.execute(
        text("SELECT 1 FROM students WHERE user_id = :u LIMIT 1"), {"u": me})).first() is not None

    staff = (await db.execute(text(
        "SELECT user_id::text AS uid, first_name, last_name, designation AS role, 'staff' AS kind "
        "FROM staff WHERE user_id IS NOT NULL AND status = 'active'"
    ))).all()
    rows = list(staff)
    if not (is_parent or is_student):  # caller is staff/principal → can also reach parents
        rows += (await db.execute(text(
            "SELECT user_id::text AS uid, first_name, last_name, 'Parent' AS role, 'parent' AS kind "
            "FROM guardians WHERE user_id IS NOT NULL"
        ))).all()

    out: list[dict] = []
    seen: set[str] = set()
    for r in rows:
        if not r.uid or r.uid == me or r.uid in seen:
            continue
        seen.add(r.uid)
        name = f"{r.first_name} {r.last_name or ''}".strip()
        out.append({"user_id": r.uid, "name": name or "(unnamed)", "role": r.role or r.kind, "kind": r.kind})
    return sorted(out, key=lambda x: x["name"].lower())


@router.post("/conversations", response_model=ConversationOut)
async def start_conversation(
    body: ConversationStart,
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ConversationOut:
    """Open (or reopen) a one-to-one thread with someone you may message.

    ``recipient_user_id`` arrives in the body and used to be taken entirely on
    trust: the Demo Student's id — a role the teacher's own contact list
    deliberately excludes — was accepted with a 200, and so was a completely
    invented uuid, which created a conversation with a participant that does not
    exist. The picker was a UI convention and nothing else.

    The check is the contact list itself rather than a second rule written
    alongside it, so the people offered and the people accepted cannot drift
    apart. It also covers existence and tenancy for free: the list is built from
    this school's own staff and guardian rows, so an id belonging to nobody, or
    to somebody in another school, is simply not in it.
    """
    if body.recipient_user_id == principal.user_id:
        raise ForbiddenError("You can't message yourself")
    allowed = {c["user_id"] for c in await _contacts_for(principal, db)}
    if str(body.recipient_user_id) not in allowed:
        raise ForbiddenError("You can't start a conversation with that person.")
    a, b = _pair(principal.user_id, body.recipient_user_id)
    repo = ConversationRepository(db)
    existing, _ = await repo.list_paginated(limit=1, offset=0, participant_a=a, participant_b=b)
    conv = existing[0] if existing else await repo.create(
        school_id=active_school_id(principal), participant_a=a, participant_b=b
    )
    # Starting a chat you deleted opens it again, still without the history you
    # deleted (Parent BUG-063).
    if existing:
        entry = (await message_clears.load(db, principal.user_id)).get(str(conv.id))
        if entry and entry.get("hidden") is True:
            await message_clears.save(db, principal.user_id, conv.id, {**entry, "hidden": False})
    out = ConversationOut.model_validate(_ser(conv))
    out.blocked = i_blocked(conv, principal.user_id)
    out.can_send = send_problem(conv, principal.user_id) is None
    return out


@router.get("/conversations", response_model=Page[ConversationOut])
async def my_conversations(
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[ConversationOut]:
    me = principal.user_id
    mine = or_(Conversation.participant_a == me, Conversation.participant_b == me)
    base = select(Conversation).where(mine)
    # Chats the caller deleted stay off their list until the thread moves on
    # (Parent BUG-063). Done in SQL so the page and its total agree.
    clears = await message_clears.load(db, me)
    for cid, entry in clears.items():
        conv_id = _uuid(cid)
        if conv_id is None or entry.get("hidden") is not True:
            continue
        last = message_clears.stamp(entry.get("last"))
        still = Conversation.last_message_at.is_(None)
        if last is not None:
            still = or_(still, Conversation.last_message_at <= last)
        base = base.where(not_(and_(Conversation.id == conv_id, still)))
    ordered = base.order_by(
        Conversation.last_message_at.desc().nullslast(), Conversation.created_at.desc()
    )
    rows = list((await db.execute(ordered.limit(pg.limit).offset(pg.offset))).scalars())
    total = len((await db.execute(base)).scalars().all())
    # Name the other end of each thread, so a portal does not have to guess it
    # from a list that was never meant to answer that question.
    others = {
        str(r.participant_b if str(r.participant_a) == str(me) else r.participant_a)
        for r in rows
    }
    names = await _names_for(db, others)
    seen = await presence.last_seen(others)
    ids = [r.id for r in rows]
    last: dict[str, object] = {}
    unread: dict[str, int] = {}
    if ids:
        for m in (await db.execute(text(
            "SELECT DISTINCT ON (conversation_id) conversation_id::text AS cid, sender_id::text AS sid, body, "
            "attachments, deleted_at, created_at FROM messages WHERE conversation_id = ANY(:ids) "
            "ORDER BY conversation_id, created_at DESC"
        ), {"ids": ids})).all():
            last[m.cid] = m
        for u in (await db.execute(text(
            "SELECT conversation_id::text AS cid, COUNT(*) AS n FROM messages WHERE conversation_id = ANY(:ids) "
            "AND sender_id <> :me AND read_at IS NULL AND deleted_at IS NULL GROUP BY conversation_id"
        ), {"ids": ids, "me": str(me)})).all():
            unread[u.cid] = int(u.n)
        # A deleted chat's old messages are not unread to its owner either.
        for cid in [str(i) for i in ids if message_clears.cutoff(clears.get(str(i))) and unread.get(str(i))]:
            unread[cid] = int(await db.scalar(text(
                "SELECT COUNT(*) FROM messages WHERE conversation_id = :c AND sender_id <> :me "
                "AND read_at IS NULL AND deleted_at IS NULL AND created_at > :cut"
            ), {"c": cid, "me": str(me), "cut": message_clears.cutoff(clears[cid])}) or 0)
    out = []
    for r in rows:
        conv = ConversationOut.model_validate(_ser(r))
        other = str(r.participant_b if str(r.participant_a) == str(me) else r.participant_a)
        name, role = names.get(other, (None, None))
        conv.other_name, conv.other_role = name, role
        # The list's preview and badges (Parent BUG-060, 063, 067, 068).
        conv.other_last_seen = seen.get(other)
        m = last.get(str(r.id))
        if m is not None and message_clears.shows_message(clears.get(str(r.id)), m.created_at):
            conv.last_message = preview(m.body, m.attachments, m.deleted_at is not None)
            conv.last_sender_id = m.sid
        s = side(r, me)
        conv.unread = unread.get(str(r.id), 0)
        conv.archived = bool(getattr(r, f"archived_{s}"))
        conv.muted = bool(getattr(r, f"muted_{s}"))
        conv.marked_unread = bool(getattr(r, f"unread_{s}"))
        conv.blocked = i_blocked(r, me)
        conv.can_send = send_problem(r, me) is None
        out.append(conv)
    return Page.create(out, total=total, params=pg)


@router.post("/conversations/{conversation_id}/messages", response_model=MessageOut)
async def send_message(
    conversation_id: str,
    body: MessageCreate,
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    conv = await _load_conversation(db, conversation_id, principal.user_id)
    # A blocked thread takes nothing, either way (migration 0013): checked here,
    # not only by the composer, so an old app or a script cannot get round it.
    problem = send_problem(conv, principal.user_id)
    if problem:
        raise ForbiddenError(problem)
    school_id = active_school_id(principal)
    # Photos and PDFs go to the school's file store; the message keeps the
    # reference, and the file is served only to the two participants (BUG-062).
    files = []
    for a in body.attachments:
        ref = await asyncio.to_thread(
            store_upload, raw_b64=a.data_b64, filename=a.file_name, content_type=a.content_type,
            key_prefix="messages", school_id=school_id, max_bytes=ATTACHMENT_MAX_BYTES,
        )
        files.append({"name": a.file_name, "type": a.content_type, "size": len(a.data_b64) * 3 // 4, "ref": ref})
    msg = await MessageRepository(db).create(
        school_id=school_id, conversation_id=conv.id,
        sender_id=principal.user_id, body=body.body.strip(), attachments=files,
    )
    me_side = side(conv, principal.user_id)
    them = other_side(me_side)
    # A new message brings an archived thread back for the person it is to.
    await ConversationRepository(db).update(conv, last_message_at=datetime.now(UTC), **{f"archived_{them}": False})
    # Notify the other participant, unless they muted this thread (BUG-068).
    other = str(conv.participant_b) if str(conv.participant_a) == principal.user_id else str(conv.participant_a)
    if not getattr(conv, f"muted_{them}"):
        await NotificationRepository(db).create(
            school_id=school_id, user_id=other, kind="message",
            title="New message", body=preview(body.body, files, False), reference_id=conv.id,
        )
    return message_out(msg)


@router.get("/conversations/{conversation_id}/messages", response_model=Page[MessageOut])
async def list_messages(
    conversation_id: str,
    pg: PaginationParams = Depends(),
    before: str | None = Query(None, description="A message id: return the page of messages just before it"),
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[MessageOut]:
    """The NEWEST page of the thread, oldest first for display.

    This used to sort oldest first and take the first 100, so a thread past 100
    messages never showed anything newer: the reply that had just arrived was
    message 101 and stayed off screen however often the portal polled. Now the
    newest ``limit`` are taken and returned in reading order; ``before`` (the
    oldest id the reader already has) pages back through the earlier ones.
    ``total`` counts the whole thread, so a client knows whether more remain.
    """
    await _load_conversation(db, conversation_id, principal.user_id)
    where = [Message.conversation_id == conversation_id]
    # After "Delete chat" the caller sees only what came after it (Parent BUG-063).
    cut = message_clears.cutoff((await message_clears.load(db, principal.user_id)).get(str(conversation_id)))
    if cut is not None:
        where.append(Message.created_at > cut)
    total = int(await db.scalar(select(func.count()).select_from(Message).where(*where)) or 0)
    page = list(where)
    if before:
        anchor = await MessageRepository(db).get(_uuid(before)) if _uuid(before) else None
        if anchor is None or str(anchor.conversation_id) != str(conversation_id):
            raise NotFoundError("That message is not in this conversation")
        # (created_at, id) is a total order, so a page boundary never skips or
        # repeats a message that shares its timestamp with the cursor.
        page.append(or_(Message.created_at < anchor.created_at,
                        and_(Message.created_at == anchor.created_at, Message.id < anchor.id)))
    newest = list((await db.execute(
        select(Message).where(*page)
        .order_by(Message.created_at.desc(), Message.id.desc())
        .limit(pg.limit).offset(pg.offset)
    )).scalars())
    newest.reverse()
    return Page.create([message_out(r) for r in newest], total=total, params=pg)


@router.patch("/conversations/{conversation_id}/read", response_model=Ok)
async def mark_read(
    conversation_id: str,
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    conv = await _load_conversation(db, conversation_id, principal.user_id)
    now = datetime.now(UTC)
    # Opening the thread clears the caller's own "mark as unread".
    if getattr(conv, f"unread_{side(conv, principal.user_id)}"):
        await ConversationRepository(db).update(conv, **{f"unread_{side(conv, principal.user_id)}": False})
    # Mark the *other* party's unread messages as read.
    await db.execute(
        update(Message)
        .where(
            Message.conversation_id == conversation_id,
            Message.sender_id != principal.user_id,
            Message.read_at.is_(None),
        )
        .values(read_at=now)
    )
    # ...and the "New message" notifications those messages raised.
    #
    # send_message files a notification against the conversation, but only the
    # messages were ever stamped here. So the bell kept counting messages the
    # reader had already opened: a teacher's message took the badge 27 -> 28,
    # and opening that very conversation left it at 28 through a poll and a
    # full reload. Reference_id is the conversation id, which is what makes
    # this addressable at all.
    conv_uuid = uuid.UUID(str(conversation_id))
    await db.execute(
        update(Notification)
        .where(
            Notification.user_id == uuid.UUID(str(principal.user_id)),
            Notification.kind == "message",
            Notification.reference_id == conv_uuid,
            Notification.read_at.is_(None),
        )
        .values(read_at=now)
    )
    return Ok()


@router.get("/messages/unread-count", response_model=UnreadCount)
async def unread_messages(
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> UnreadCount:
    me = principal.user_id
    mine = or_(Conversation.participant_a == me, Conversation.participant_b == me)
    stmt = (
        select(func.count())
        .select_from(Message)
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(mine, Message.sender_id != me, Message.read_at.is_(None), Message.deleted_at.is_(None))
    )
    # The sidebar's Messages badge reads this (Teacher BUG-001): it must agree
    # with the list, which counts neither taken-back messages nor deleted chats.
    hidden = _cleared_messages(await message_clears.load(db, me))
    if hidden is not None:
        stmt = stmt.where(hidden)
    return UnreadCount(unread=int(await db.scalar(stmt) or 0))
