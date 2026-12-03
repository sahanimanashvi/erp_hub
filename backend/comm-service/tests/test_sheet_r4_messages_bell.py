"""Bug sheet, Messages and the bell (round 4).

* Parent BUG-063: a chat can be deleted, for yourself, WhatsApp style - it
  leaves your list with its history and comes back only with a new message.
* Teacher TEST 2 BUG-001: the sidebar's unread count (messages/unread-count)
  agrees with the list: no taken-back messages, nothing from a deleted chat.
* Teacher TEST 2 BUG-022: "Online" / "Last seen" for the other person, from a
  presence stamp every comm call leaves in Redis.
"""

from __future__ import annotations

import asyncio
import inspect
import os
import sys
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace as NS

import pytest
from sqlalchemy.dialects import postgresql

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ForbiddenError  # noqa: E402

from app import message_clears as mc  # noqa: E402
from app import presence  # noqa: E402
from app.api.routes import message_actions as ma  # noqa: E402
from app.api.routes import messages as msgs  # noqa: E402
from app.api.routes import notifications as notes  # noqa: E402
from app.schemas import ConversationOut  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402

ME, THEM = str(uuid.uuid4()), str(uuid.uuid4())
NOW = datetime(2026, 11, 24, 10, 0, tzinfo=UTC)


def _sql(stmt) -> str:
    return str(stmt.compile(dialect=postgresql.dialect()))


def _conv(**kw):
    base = dict(id=uuid.uuid4(), participant_a=ME, participant_b=THEM, last_message_at=NOW,
                created_at=NOW - timedelta(days=3), school_id=uuid.uuid4(),
                archived_a=False, archived_b=False, muted_a=False, muted_b=False, unread_a=True, unread_b=False)
    base.update(kw)
    return NS(**base)


class _ConvRepo:
    def __init__(self, conv):
        self.conv = conv

    async def get(self, _id):
        return self.conv

    async def update(self, obj, **changes):
        for k, v in changes.items():
            setattr(obj, k, v)
        return obj

    async def list_paginated(self, **_kw):
        return [self.conv], 1


class _Db:
    """Records what a route asks the database, answering with nothing much."""

    def __init__(self, scalar=None):
        self.statements: list = []
        self._scalar = scalar

    async def scalar(self, stmt, *_a):
        self.statements.append(stmt)
        return self._scalar

    async def execute(self, stmt, *_a):
        self.statements.append(stmt)
        return NS(scalars=lambda: _Rows(), all=lambda: [])


class _Rows(list):
    def all(self):
        return list(self)


# ---- BUG-063: delete a chat for yourself -------------------------------------------------

def test_bug_063_a_deleted_chat_stays_off_the_list_until_it_moves_on():
    entry = mc.entry_for(NOW - timedelta(minutes=1), NOW, hidden=True)
    assert mc.hides(entry, NOW)  # nothing new yet
    assert not mc.hides(entry, NOW + timedelta(seconds=5))  # a new message arrived
    assert mc.hides(mc.entry_for(None, None), None)  # an empty thread, deleted
    assert not mc.hides({**entry, "hidden": False}, NOW)  # started again from the picker


def test_bug_063_only_what_came_after_the_delete_is_shown():
    entry = mc.entry_for(NOW, NOW)
    assert not mc.shows_message(entry, NOW)
    assert not mc.shows_message(entry, NOW - timedelta(hours=1))
    assert mc.shows_message(entry, NOW + timedelta(seconds=1))
    assert mc.shows_message(None, NOW)


def test_bug_063_a_malformed_document_hides_nothing():
    for junk in ("x", 3, None, {"hidden": "yes"}, {"before": 12, "hidden": True}):
        assert mc.cutoff(junk) is None
    assert not mc.hides({"hidden": "yes"}, NOW)


def test_bug_063_delete_chat_is_for_the_caller_only(monkeypatch):
    conv = _conv()
    saved = []

    async def _save(db, user_id, cid, entry):
        saved.append((user_id, cid, entry))

    monkeypatch.setattr(ma, "ConversationRepository", lambda db: _ConvRepo(conv))
    monkeypatch.setattr(ma.message_clears, "save", _save)
    db = _Db(scalar=NOW - timedelta(minutes=2))
    asyncio.run(ma.delete_chat(str(conv.id), principal=NS(user_id=ME), db=db))

    (user_id, cid, entry), = saved
    assert user_id == ME and cid == conv.id
    assert entry["hidden"] is True and mc.cutoff(entry) == NOW - timedelta(minutes=2)
    # My own "mark as unread" goes; theirs is not mine to touch.
    assert conv.unread_a is False
    # The bell's message notifications for this chat are read, and only mine.
    bell = [s for s in db.statements if "UPDATE notifications" in _sql(s)]
    assert bell and "notifications.user_id" in _sql(bell[0])

    with pytest.raises(ForbiddenError):
        asyncio.run(ma.delete_chat(str(conv.id), principal=NS(user_id=str(uuid.uuid4())), db=_Db()))


def test_bug_063_the_route_is_delete_on_the_conversation():
    routes = {(r.path, tuple(sorted(r.methods))) for r in ma.router.routes}
    assert ("/api/comm/conversations/{conversation_id}", ("DELETE",)) in routes


def test_bug_063_the_list_leaves_out_deleted_chats(monkeypatch):
    gone = uuid.uuid4()

    async def _load(db, user_id):
        return {str(gone): mc.entry_for(NOW, NOW, hidden=True)}

    monkeypatch.setattr(msgs.message_clears, "load", _load)
    db = _Db()
    asyncio.run(msgs.my_conversations(pg=PaginationParams(limit=50, offset=0), principal=NS(user_id=ME), db=db))
    page_sql = _sql(db.statements[0])
    assert "NOT (conversations.id = " in page_sql and "conversations.last_message_at <=" in page_sql


class _ThreadDb:
    """A thread of ``n`` messages, a minute apart. It answers the route's two
    queries the way Postgres would for the SQL the route sends: the count, and
    the page, newest first, cut at the LIMIT. The SQL is kept for the asserts."""

    def __init__(self, conv_id, n):
        self.rows = [NS(id=uuid.UUID(int=i + 1), conversation_id=conv_id, sender_id=THEM, body=f"m{i + 1}",
                        read_at=None, created_at=NOW + timedelta(minutes=i), attachments=[],
                        edited_at=None, deleted_at=None) for i in range(n)]
        self.sql: list[str] = []
        self.only_before: int | None = None  # set by a test that pages back

    async def scalar(self, stmt, *_a):
        self.sql.append(_sql(stmt))
        return len(self.rows)

    async def execute(self, stmt, *_a):
        sql = _sql(stmt)
        self.sql.append(sql)
        rows = self.rows[: self.only_before] if self.only_before is not None else self.rows
        assert "ORDER BY messages.created_at DESC, messages.id DESC" in sql
        page = list(reversed(rows))[: stmt._limit_clause.value]
        return NS(scalars=lambda: _Rows(page))


def _thread(monkeypatch, conv, clears=None):
    async def _load(db, user_id):
        return clears or {}

    async def _conv_of(db, cid, uid):
        return conv

    monkeypatch.setattr(msgs, "_load_conversation", _conv_of)
    monkeypatch.setattr(msgs.message_clears, "load", _load)


def test_long_thread_returns_its_newest_messages_in_reading_order(monkeypatch):
    """A thread past 100 messages showed only its oldest 100: the newest reply
    never appeared, however often the portal polled."""
    conv = _conv()
    _thread(monkeypatch, conv)
    db = _ThreadDb(conv.id, 150)
    out = asyncio.run(msgs.list_messages(str(conv.id), pg=PaginationParams(limit=100, offset=0),
                                         before=None, principal=NS(user_id=ME), db=db))
    bodies = [m.body for m in out.items]
    assert bodies[0] == "m51" and bodies[-1] == "m150" and len(bodies) == 100
    assert out.meta.total == 150  # so the portal knows there is more to load


def test_long_thread_pages_back_with_before(monkeypatch):
    conv = _conv()
    _thread(monkeypatch, conv)
    db = _ThreadDb(conv.id, 150)
    anchor = db.rows[50]  # m51, the oldest the portal has

    class _Msgs:
        async def get(self, _id):
            return anchor

    monkeypatch.setattr(msgs, "MessageRepository", lambda _db: _Msgs())
    db.only_before = 50  # what the cursor clause leaves
    out = asyncio.run(msgs.list_messages(str(conv.id), pg=PaginationParams(limit=100, offset=0),
                                         before=str(anchor.id), principal=NS(user_id=ME), db=db))
    assert [m.body for m in out.items] == [f"m{i}" for i in range(1, 51)]
    page_sql = db.sql[-1]
    assert "messages.created_at < " in page_sql and "messages.id < " in page_sql


def test_long_thread_cursor_must_be_in_this_thread(monkeypatch):
    conv = _conv()
    _thread(monkeypatch, conv)

    class _Msgs:
        async def get(self, _id):
            return NS(id=uuid.uuid4(), conversation_id=uuid.uuid4(), created_at=NOW)

    monkeypatch.setattr(msgs, "MessageRepository", lambda _db: _Msgs())
    with pytest.raises(msgs.NotFoundError):
        asyncio.run(msgs.list_messages(str(conv.id), pg=PaginationParams(limit=100, offset=0),
                                       before=str(uuid.uuid4()), principal=NS(user_id=ME), db=_ThreadDb(conv.id, 3)))


def test_bug_063_the_thread_shows_only_what_followed(monkeypatch):
    conv = _conv()
    _thread(monkeypatch, conv, {str(conv.id): mc.entry_for(NOW, NOW)})
    db = _ThreadDb(conv.id, 3)
    asyncio.run(msgs.list_messages(str(conv.id), pg=PaginationParams(limit=100, offset=0),
                                   before=None, principal=NS(user_id=ME), db=db))
    assert all("messages.created_at >" in q for q in db.sql)  # the count and the page


def test_bug_063_starting_the_chat_again_brings_it_back_empty(monkeypatch):
    conv = _conv()
    saved = []

    async def _contacts(principal, db):
        return [{"user_id": THEM}]

    async def _load(db, user_id):
        return {str(conv.id): mc.entry_for(NOW, NOW, hidden=True)}

    async def _save(db, user_id, cid, entry):
        saved.append(entry)

    monkeypatch.setattr(msgs, "_contacts_for", _contacts)
    monkeypatch.setattr(msgs, "ConversationRepository", lambda db: _ConvRepo(conv))
    monkeypatch.setattr(msgs.message_clears, "load", _load)
    monkeypatch.setattr(msgs.message_clears, "save", _save)
    monkeypatch.setattr(msgs, "_ser", lambda c: {"id": str(c.id), "participant_a": ME, "participant_b": THEM,
                                                 "last_message_at": NOW, "created_at": NOW})
    body = msgs.ConversationStart(recipient_user_id=THEM)
    asyncio.run(msgs.start_conversation(body, principal=NS(user_id=ME, school_id=str(conv.school_id)), db=None))
    assert saved and saved[0]["hidden"] is False and mc.cutoff(saved[0]) == NOW  # history still hidden


def test_bug_063_no_migration_the_store_is_user_preferences():
    src = inspect.getsource(mc)
    assert "user_preferences" in src and "ON CONFLICT (user_id, key)" in src
    versions = _HERE.parents[1] / "alembic" / "versions"
    assert not any("clear" in p.name for p in versions.iterdir())


# ---- Teacher BUG-001: the sidebar's count agrees with the list -----------------------------

def test_tch_bug_001_unread_count_skips_deleted_messages_and_deleted_chats(monkeypatch):
    gone = uuid.uuid4()

    async def _load(db, user_id):
        return {str(gone): mc.entry_for(NOW, NOW)}

    monkeypatch.setattr(msgs.message_clears, "load", _load)
    db = _Db(scalar=4)
    out = asyncio.run(msgs.unread_messages(principal=NS(user_id=ME), db=db))
    assert out.unread == 4
    sql = _sql(db.statements[-1])
    assert "messages.deleted_at IS NULL" in sql
    assert "NOT (messages.conversation_id = " in sql and "messages.created_at <=" in sql


# ---- Teacher BUG-022: online / last seen ---------------------------------------------------

class _Redis:
    def __init__(self, fail=False):
        self.kv: dict[str, str] = {}
        self.fail = fail

    async def set(self, k, v, ex=None):
        if self.fail:
            raise ConnectionError("down")
        self.kv[k] = v
        self.ex = ex

    async def mget(self, keys):
        if self.fail:
            raise ConnectionError("down")
        return [self.kv.get(k) for k in keys]


def test_tch_bug_022_a_comm_call_leaves_a_presence_stamp(monkeypatch):
    r = _Redis()
    monkeypatch.setattr(presence, "_redis", r)
    asyncio.run(presence.touch(ME, now=NOW))
    assert r.ex == 30 * 24 * 3600
    assert asyncio.run(presence.last_seen([ME, THEM])) == {ME: NOW}


def test_tch_bug_022_presence_never_fails_a_request(monkeypatch):
    monkeypatch.setattr(presence, "_redis", _Redis(fail=True))
    asyncio.run(presence.touch(ME))
    assert asyncio.run(presence.last_seen([ME])) == {}
    monkeypatch.setattr(presence, "_redis", None)
    assert asyncio.run(presence.last_seen([ME])) == {}


def test_tch_bug_022_every_messages_route_and_the_bell_poll_stamp_presence():
    for router in (msgs.router, ma.router):
        assert router.dependencies, "the router does not record presence"
    assert "_seen" in inspect.signature(notes.unread_count).parameters


def test_tch_bug_022_the_thread_list_and_contacts_carry_last_seen(monkeypatch):
    assert "other_last_seen" in ConversationOut.model_fields
    r = _Redis()
    monkeypatch.setattr(presence, "_redis", r)
    asyncio.run(presence.touch(THEM, now=NOW))

    async def _contacts(principal, db):
        return [{"user_id": THEM, "name": "A", "role": "Parent", "kind": "parent"},
                {"user_id": str(uuid.uuid4()), "name": "B", "role": "Parent", "kind": "parent"}]

    monkeypatch.setattr(msgs, "_contacts_for", _contacts)
    out = asyncio.run(msgs.message_contacts(principal=NS(user_id=ME), db=None))
    assert out[0]["last_seen"] == NOW.isoformat() and out[1]["last_seen"] is None
