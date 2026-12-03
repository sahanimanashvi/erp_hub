"""Delete a chat for yourself (Parent BUG-063), WhatsApp style.

Deleting a chat clears its history from YOUR view and takes the thread off your
list; the other person keeps everything. When a new message arrives, by either
of you, the thread comes back holding only what was said after the delete.
Starting a conversation with the same person again opens the same (empty to
you) thread.

Where it is kept: erp-service's ``user_preferences`` document (one per user and
key, jsonb), which already exists for per-user state that is the user's own and
nobody else's. That avoids a migration for what is two timestamps per thread,
and it is safe for a user to be able to write it: all it can do is hide or show
history in their own view of threads they are already in. The document is

    {"<conversation id>": {"before": <iso>|null, "last": <iso>|null, "hidden": bool}}

* ``before`` - the newest message's created_at when the chat was deleted, on the
  database's clock like every created_at: messages at or before it are hidden.
* ``last`` - the thread's last_message_at at that moment, on the app's clock
  like last_message_at itself: the thread is off the list until it moves on.
  Two stamps, because the two columns are written by different clocks.
* ``hidden`` - off the list; starting the conversation again turns it off.

Anything malformed in the document is ignored: it is user-writable through the
ERP preferences API, so it is read defensively.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

#: The user_preferences key (String(64) there).
KEY = "comm.messages.cleared"


def stamp(v) -> datetime | None:
    if not isinstance(v, str) or not v:
        return None
    try:
        d = datetime.fromisoformat(v)
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=UTC)


def _aware(d: datetime | None) -> datetime | None:
    if d is None:
        return None
    return d if d.tzinfo else d.replace(tzinfo=UTC)


def cutoff(entry) -> datetime | None:
    """Messages created at or before this are hidden from the caller."""
    return stamp(entry.get("before")) if isinstance(entry, dict) else None


def hides(entry, last_message_at: datetime | None) -> bool:
    """Whether the thread stays off the caller's list."""
    if not isinstance(entry, dict) or entry.get("hidden") is not True:
        return False
    last = stamp(entry.get("last"))
    now_last = _aware(last_message_at)
    if now_last is None:
        return True
    return last is not None and now_last <= last


def shows_message(entry, created_at: datetime | None) -> bool:
    cut = cutoff(entry)
    return cut is None or created_at is None or _aware(created_at) > cut


async def load(db: AsyncSession, user_id) -> dict[str, dict]:
    """The caller's deleted chats, by conversation id. Empty if none, or if the
    document cannot be read: then nothing is hidden, which is the old behaviour."""
    try:
        async with db.begin_nested():
            row = (await db.execute(
                text("SELECT value FROM user_preferences WHERE user_id = :u AND key = :k"),
                {"u": str(user_id), "k": KEY},
            )).first()
    except Exception:  # noqa: BLE001 - a missing table must not break Messages
        return {}
    value = row[0] if row else None
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return {}
    if not isinstance(value, dict):
        return {}
    return {str(k): v for k, v in value.items() if isinstance(v, dict)}


async def save(db: AsyncSession, user_id, conversation_id, entry: dict) -> None:
    """Set one thread's entry, leaving the others in the document as they are."""
    await db.execute(
        text(
            "INSERT INTO user_preferences (user_id, key, value) "
            "VALUES (:u, :k, CAST(:v AS jsonb)) "
            "ON CONFLICT (user_id, key) DO UPDATE "
            "SET value = user_preferences.value || EXCLUDED.value, updated_at = now()"
        ),
        {"u": str(user_id), "k": KEY, "v": json.dumps({str(conversation_id): entry})},
    )


def entry_for(before: datetime | None, last: datetime | None, hidden: bool = True) -> dict:
    return {
        "before": _aware(before).isoformat() if before else None,
        "last": _aware(last).isoformat() if last else None,
        "hidden": hidden,
    }
