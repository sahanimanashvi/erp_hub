"""How a direct message and a thread read to one participant (Parent BUG-060 to 068).

Pure: the routes hand rows in. Kept apart from the routes so the list, the
thread and the edit endpoints describe a message the same way.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.schemas import AttachmentOut, MessageOut

#: A sender may change or take back a message this long after sending it.
EDIT_WINDOW = timedelta(minutes=15)

DELETED_TEXT = "Message deleted"


def side(conv, user_id) -> str:
    """"a" or "b": which participant this user is in the conversation."""
    return "a" if str(conv.participant_a) == str(user_id) else "b"


def other_side(s: str) -> str:
    return "b" if s == "a" else "a"


def i_blocked(conv, user_id) -> bool:
    """This participant has blocked the other person (migration 0013)."""
    return bool(getattr(conv, f"blocked_{side(conv, user_id)}", False))


def send_problem(conv, user_id) -> str | None:
    """Why this participant cannot send in the thread right now, or None.

    A block stops the thread both ways: the blocked person cannot reach the one
    who blocked them, and the one who blocked must unblock before writing again,
    so a block never leaves a one-sided conversation. The person who was blocked
    is not told by whom or why; their composer just says they cannot reply.
    """
    s = side(conv, user_id)
    if getattr(conv, f"blocked_{s}", False):
        return "You blocked this person. Unblock them to send a message."
    if getattr(conv, f"blocked_{other_side(s)}", False):
        return "You can't reply to this conversation."
    return None


def message_out(m) -> MessageOut:
    """The message as the API shows it: attachments by name only (the file is
    fetched through its own, checked endpoint), and nothing of a deleted one."""
    deleted = m.deleted_at is not None
    files = [] if deleted else [
        AttachmentOut(index=i, name=str(a.get("name") or "file"), type=str(a.get("type") or ""), size=int(a.get("size") or 0))
        for i, a in enumerate(m.attachments or [])
    ]
    return MessageOut(
        id=str(m.id), conversation_id=str(m.conversation_id), sender_id=str(m.sender_id),
        body="" if deleted else m.body, read_at=m.read_at, created_at=m.created_at,
        attachments=files, edited_at=None if deleted else m.edited_at, deleted_at=m.deleted_at,
    )


def preview(body: str | None, attachments: list | None, deleted: bool) -> str:
    """One line for the conversation list."""
    if deleted:
        return DELETED_TEXT
    text = " ".join((body or "").split())
    if text:
        return text[:120]
    files = attachments or []
    if not files:
        return ""
    kind = "Photo" if all(str(a.get("type", "")).startswith("image/") for a in files) else "File"
    return kind if len(files) == 1 else f"{len(files)} {kind.lower()}s"


def edit_problem(m, user_id, now: datetime | None = None) -> str | None:
    """Why this user cannot edit or delete this message now, or None."""
    if str(m.sender_id) != str(user_id):
        return "You can only change your own messages."
    if m.deleted_at is not None:
        return "This message was deleted."
    now = now or datetime.now(UTC)
    created = m.created_at if m.created_at.tzinfo else m.created_at.replace(tzinfo=UTC)
    if now - created > EDIT_WINDOW:
        return "A message can be changed or deleted only within 15 minutes of sending it."
    return None
