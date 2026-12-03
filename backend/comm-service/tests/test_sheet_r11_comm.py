"""Sheet round 11: BUG-157 (one notice for several roles) and BUG-158 (an e-mail
with no mail provider is refused, not delivered in-app and called sent)."""

from __future__ import annotations

import asyncio
import os
import uuid
from datetime import UTC, datetime

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.announcements as routes  # noqa: E402
import app.api.routes.outbound as outbound  # noqa: E402
import pytest  # noqa: E402
from app.models import Announcement  # noqa: E402
from app.schemas import AnnouncementCreate, OutboundSend  # noqa: E402
from skolar_common.exceptions import ValidationError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402
from sqlalchemy import select  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402

MEMBERS = {
    "student": ["s1", "s2"], "parent": ["p1", "s1"], "teacher": ["t1"], "staff": ["st1"],
    "accountant": [], "hr": [], "principal": ["boss"],
}


def _publish(monkeypatch, audience_type: str, audience_value: str | None):
    school = str(uuid.uuid4())
    bells: list[list[str]] = []
    saved: dict = {}

    class Repo:
        def __init__(self, db):
            pass

        async def create(self, **fields):
            saved.update(fields)
            return Announcement(id=uuid.uuid4(), created_at=datetime.now(UTC), **fields)

    async def members(db, school_id, role=None):
        return list(MEMBERS.get(role, [])) if role else ["everyone"]

    async def notify(db, *, user_ids, **_):
        bells.append(list(user_ids))

    monkeypatch.setattr(routes, "AnnouncementRepository", Repo)
    monkeypatch.setattr(routes, "members_of_school", members)
    monkeypatch.setattr(routes, "notify_users", notify)
    monkeypatch.setattr(routes, "active_school_id", lambda p: school)
    body = AnnouncementCreate(title="R11 test notice", body="R11 test notice",
                              audience_type=audience_type, audience_value=audience_value)
    asyncio.run(routes.create_announcement(body, Principal(user_id="boss", role=Role.PRINCIPAL), object()))
    return saved, bells


def test_audience_roles_reads_one_role_and_a_list():
    assert routes.audience_roles("student") == ["student"]
    assert routes.audience_roles(" student , parent,student ") == ["student", "parent"]
    assert routes.audience_roles(None) == []


def test_one_notice_for_several_roles_is_one_row_and_rings_each_once(monkeypatch):
    saved, bells = _publish(monkeypatch, "role", "student, parent")
    assert saved["audience_value"] == "student,parent"
    # s1 is in both lists and is told once.
    assert bells == [["s1", "s2", "p1"]]


def test_employees_in_a_list_still_reach_every_employee_role(monkeypatch):
    _, bells = _publish(monkeypatch, "role", "staff,parent")
    # notify_users itself leaves the author out (exclude=); the stub keeps them.
    assert sorted(bells[0]) == sorted(["st1", "t1", "boss", "p1", "s1"])


def test_an_old_single_role_notice_reaches_the_same_people(monkeypatch):
    saved, bells = _publish(monkeypatch, "role", "student")
    assert saved["audience_value"] == "student"
    assert bells == [["s1", "s2"]]


def test_a_role_notice_with_no_role_is_refused(monkeypatch):
    with pytest.raises(ValidationError):
        _publish(monkeypatch, "role", " , ")


def _sql(targets: list[str]) -> str:
    stmt = select(Announcement.id).where(routes._for_roles(targets))
    return str(stmt.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))


def test_a_reader_sees_a_notice_whose_list_holds_their_role():
    sql = _sql(["teacher", "staff"])
    # The old exact match is kept, and an entry of a list matches too.
    assert "audience_value IN ('teacher', 'staff')" in sql
    sql = sql.replace("%%", "%")  # the literal render escapes % for the driver
    assert "LIKE '%,teacher,%'" in sql and "LIKE '%,staff,%'" in sql
    assert "concat(',', announcements.audience_value, ',')" in sql


# ---- BUG-158 -----------------------------------------------------------------

def _send(channel: str, require: bool) -> OutboundSend:
    return OutboundSend(channel=channel, audience_type="staff", ids=[str(uuid.uuid4())],
                        subject="R11 test", body="R11 test body", require_channel=require)


def test_a_required_email_with_no_mail_provider_is_refused(monkeypatch):
    monkeypatch.setattr(outbound.channels, "email_enabled", lambda: False)
    with pytest.raises(ValidationError, match="not sent: no e-mail provider"):
        outbound.refuse_unconfigured_channel(_send("email", True))


def test_a_required_sms_with_no_gateway_is_refused(monkeypatch):
    monkeypatch.setattr(outbound.channels, "sms_enabled", lambda: False)
    with pytest.raises(ValidationError, match="not sent: no SMS gateway"):
        outbound.refuse_unconfigured_channel(_send("sms", True))


def test_a_configured_channel_or_an_unrequired_send_goes_ahead(monkeypatch):
    monkeypatch.setattr(outbound.channels, "email_enabled", lambda: True)
    outbound.refuse_unconfigured_channel(_send("email", True))
    monkeypatch.setattr(outbound.channels, "email_enabled", lambda: False)
    # Every other screen sends without the flag and behaves as before.
    outbound.refuse_unconfigured_channel(_send("email", False))
    assert OutboundSend(channel="email", audience_type="school", body="x").require_channel is False


def test_send_message_refuses_before_anything_is_delivered(monkeypatch):
    monkeypatch.setattr(outbound.channels, "email_enabled", lambda: False)
    touched: list[str] = []

    async def recipients(*a, **k):
        touched.append("recipients")
        return []

    monkeypatch.setattr(outbound, "_recipients", recipients)
    monkeypatch.setattr(outbound, "active_school_id", lambda p: str(uuid.uuid4()))
    with pytest.raises(ValidationError):
        asyncio.run(outbound.send_message(_send("email", True), Principal(user_id="boss", role=Role.PRINCIPAL), object()))
    assert touched == []
