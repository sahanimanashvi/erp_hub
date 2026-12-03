"""Block a person and report a message to the principal (App Review guideline 1.2)."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace as NS

import pytest
from pydantic import ValidationError

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError  # noqa: E402
from skolar_common.rbac import Role  # noqa: E402

from app import message_view as mv  # noqa: E402
from app.api.routes import message_actions as ma  # noqa: E402
from app.api.routes import message_reports as mr  # noqa: E402
from app.api.routes import messages as msgs  # noqa: E402
from app.schemas import MessageCreate, MessageReportCreate, MessageReportUpdate  # noqa: E402

ME, THEM, SCHOOL = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
PRINCIPAL_ID = str(uuid.uuid4())


def _conv(**kw):
    base = {"id": uuid.uuid4(), "participant_a": ME, "participant_b": THEM}
    base.update(dict.fromkeys(
        ("archived_a", "archived_b", "muted_a", "muted_b",
         "unread_a", "unread_b", "blocked_a", "blocked_b"),
        False))
    base.update(kw)
    return NS(**base)


def _msg(conv, sender, body="hello", minutes_ago=1, deleted=False):
    return NS(id=uuid.uuid4(), conversation_id=conv.id, sender_id=sender,
              body="" if deleted else body,
              created_at=datetime.now(UTC) - timedelta(minutes=minutes_ago),
              deleted_at=datetime.now(UTC) if deleted else None,
              attachments=[], read_at=None, edited_at=None)


class _Repo:
    def __init__(self, obj=None):
        self.obj, self.created = obj, None

    async def get(self, _id):
        return self.obj

    async def update(self, obj, **changes):
        for k, v in changes.items():
            setattr(obj, k, v)
        return obj

    async def create(self, **kw):
        self.created = NS(id=uuid.uuid4(), created_at=datetime.now(UTC), resolution_note=None,
                          resolved_by=None, resolved_at=None, **kw)
        return self.created


class _Rows:
    def __init__(self, rows):
        self.rows = rows

    def scalars(self):
        return self.rows


class _Db:
    """Just enough of an AsyncSession for the report route."""

    def __init__(self, messages):
        self.messages = {m.id: m for m in messages}

    async def get(self, _model, mid):
        return self.messages.get(mid)

    async def execute(self, _stmt):
        return _Rows(sorted(self.messages.values(), key=lambda m: m.created_at, reverse=True))


# ---- Block ---------------------------------------------------------------

def test_nobody_can_send_in_a_blocked_thread():
    assert mv.send_problem(_conv(), ME) is None
    blocked_by_me = _conv(blocked_a=True)
    assert "Unblock" in mv.send_problem(blocked_by_me, ME)
    # The person who was blocked is told they cannot reply, not who did what.
    assert mv.send_problem(blocked_by_me, THEM) == "You can't reply to this conversation."
    assert mv.i_blocked(blocked_by_me, ME) and not mv.i_blocked(blocked_by_me, THEM)


def test_block_is_the_callers_own_flag(monkeypatch):
    conv = _conv()
    monkeypatch.setattr(ma, "ConversationRepository", lambda db: _Repo(conv))
    them = NS(user_id=THEM)
    block, unblock = ma.ConversationPrefs(blocked=True), ma.ConversationPrefs(blocked=False)
    asyncio.run(ma.set_prefs(str(conv.id), block, principal=them, db=None))
    assert conv.blocked_b and not conv.blocked_a
    asyncio.run(ma.set_prefs(str(conv.id), unblock, principal=them, db=None))
    assert not conv.blocked_b


def test_the_server_refuses_a_message_into_a_blocked_thread(monkeypatch):
    conv = _conv(blocked_b=True)

    async def load(_db, _cid, _uid):
        return conv

    monkeypatch.setattr(msgs, "_load_conversation", load)
    with pytest.raises(ForbiddenError, match="can't reply"):
        asyncio.run(msgs.send_message(str(conv.id), MessageCreate(body="hi"),
                                      principal=NS(user_id=ME, school_id=SCHOOL), db=None))


# ---- Report --------------------------------------------------------------

@pytest.fixture
def wired(monkeypatch):
    """The report route with its database, names and bell replaced."""
    conv = _conv()
    reports, convs, sent = _Repo(), _Repo(conv), []

    async def load(_db, _cid, _uid):
        return conv

    async def names(_db, ids):
        return {ME: ("Sunita Joshi", "Parent"), THEM: ("Meera Iyer", "Teacher")}

    async def principals(_db, school_id, role=None):
        assert role == Role.PRINCIPAL.value
        return [PRINCIPAL_ID]

    async def notify(_db, **kw):
        sent.append(kw)
        return 1

    monkeypatch.setattr(mr, "_load_conversation", load)
    monkeypatch.setattr(mr, "_names_for", names)
    monkeypatch.setattr(mr, "members_of_school", principals)
    monkeypatch.setattr(mr, "notify_users", notify)
    monkeypatch.setattr(mr, "MessageReportRepository", lambda db: reports)
    monkeypatch.setattr(mr, "ConversationRepository", lambda db: convs)
    return NS(conv=conv, reports=reports, sent=sent)


def _report(db, conv, **body):
    return asyncio.run(mr.report_conversation(
        str(conv.id), MessageReportCreate(**body),
        principal=NS(user_id=ME, school_id=SCHOOL), db=db))


def test_reporting_one_message_keeps_a_copy_and_rings_the_principal(wired):
    theirs = _msg(wired.conv, THEM, "you are useless")
    out = _report(_Db([theirs]), wired.conv, reason="harassment", note=" rude ",
                  message_id=str(theirs.id))
    assert out.status == "open" and out.reported_user_id == THEM and out.reporter_id == ME
    assert out.note == "rude"
    assert [e.body for e in out.evidence] == ["you are useless"]
    assert out.reported_name == "Meera Iyer"
    assert not wired.conv.blocked_a
    [bell] = wired.sent
    assert bell["user_ids"] == [PRINCIPAL_ID] and bell["kind"] == "message_report"
    assert "Meera Iyer" in bell["body"] and bell["email_sms"] is False


def test_report_and_block_in_one_step(wired):
    theirs = _msg(wired.conv, THEM)
    _report(_Db([theirs]), wired.conv, reason="spam", message_id=str(theirs.id), block=True)
    assert wired.conv.blocked_a and not wired.conv.blocked_b


def test_only_the_other_persons_live_messages_can_be_reported(wired):
    mine = _msg(wired.conv, ME)
    gone = _msg(wired.conv, THEM, deleted=True)
    with pytest.raises(ForbiddenError):
        _report(_Db([mine]), wired.conv, reason="spam", message_id=str(mine.id))
    with pytest.raises(AppError, match="deleted"):
        _report(_Db([gone]), wired.conv, reason="spam", message_id=str(gone.id))
    with pytest.raises(NotFoundError):
        _report(_Db([]), wired.conv, reason="spam", message_id=str(uuid.uuid4()))
    assert wired.reports.created is None and wired.sent == []


def test_reporting_the_chat_keeps_its_recent_messages_in_order(wired):
    a = _msg(wired.conv, THEM, "first", minutes_ago=5)
    b = _msg(wired.conv, ME, "reply", minutes_ago=4)
    c = _msg(wired.conv, THEM, "gone", minutes_ago=3, deleted=True)
    d = _msg(wired.conv, THEM, "last", minutes_ago=2)
    out = _report(_Db([a, b, c, d]), wired.conv, reason="inappropriate")
    assert [e.body for e in out.evidence] == ["first", "reply", "last"]
    assert out.message_id is None


def test_a_chat_with_nothing_from_them_cannot_be_reported(wired):
    with pytest.raises(AppError, match="nothing|not sent"):
        _report(_Db([_msg(wired.conv, ME)]), wired.conv, reason="other")


def test_what_a_report_may_say():
    with pytest.raises(ValidationError):
        MessageReportCreate(reason="because")
    with pytest.raises(ValidationError):
        MessageReportCreate(reason="other", note="x" * 1001)
    with pytest.raises(ValidationError):
        MessageReportUpdate(status="deleted")


# ---- Who reads reports -----------------------------------------------------

@pytest.mark.parametrize(
    "role", [Role.TEACHER, Role.STAFF, Role.PARENT, Role.STUDENT, Role.ACCOUNTANT, Role.HR])
def test_only_the_principal_reads_reports(role):
    with pytest.raises(ForbiddenError):
        asyncio.run(mr._review(principal=NS(role=role)))
    for ok in (Role.PRINCIPAL, Role.SUPERADMIN):
        asyncio.run(mr._review(principal=NS(role=ok)))


def test_closing_a_report_records_who_and_when(monkeypatch):
    row = NS(id=uuid.uuid4(), conversation_id=uuid.uuid4(), message_id=None, reporter_id=ME,
             reported_user_id=THEM, reason="spam", note=None, evidence=[], status="open",
             resolution_note=None, resolved_by=None, resolved_at=None, created_at=datetime.now(UTC))

    async def names(_db, ids):
        return {}

    async def priors(_db, rows):
        return {}

    monkeypatch.setattr(mr, "MessageReportRepository", lambda db: _Repo(row))
    monkeypatch.setattr(mr, "_names_for", names)
    monkeypatch.setattr(mr, "_priors", priors)
    head = NS(user_id=PRINCIPAL_ID)
    done = MessageReportUpdate(status="reviewed", resolution_note="Spoke to them")
    out = asyncio.run(mr.resolve_report(str(row.id), done, principal=head, db=None))
    assert out.status == "reviewed" and out.resolved_by == PRINCIPAL_ID
    assert out.resolved_at is not None
    assert out.resolution_note == "Spoke to them"
    out = asyncio.run(mr.resolve_report(str(row.id), MessageReportUpdate(status="open"),
                                        principal=NS(user_id=PRINCIPAL_ID), db=None))
    assert out.resolved_by is None and out.resolved_at is None


def test_the_migration_is_additive_and_follows_0012():
    src = (_HERE.parents[1] / "alembic" / "versions" / "0013_message_safety.py").read_text()
    assert 'down_revision = "0012_portal_visitors_blog_exits"' in src
    assert len("0013_message_safety") <= 32
    assert "tenant_rls_policy('message_reports')" in src
    upgrade = src.split("def upgrade")[0]
    assert "DROP" not in upgrade
