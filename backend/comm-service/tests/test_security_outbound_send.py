"""Security regression: outbound SMS / WhatsApp / e-mail is the principal's.

``POST /api/comm/outbound`` and ``/outbound/prospects`` needed COMM_ANNOUNCE,
which every teacher holds, so any teacher could text, WhatsApp or e-mail the
whole school or every admission enquiry from a console, with no cap on the
message and no audit entry. The screens that send are all the principal's.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from types import SimpleNamespace as NS

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from pydantic import ValidationError as PydanticError  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Principal, Role  # noqa: E402

from app.api.routes import outbound  # noqa: E402
from app.schemas import OUTBOUND_BODY_MAX, OutboundSend  # noqa: E402

SCHOOL = str(uuid.uuid4())


def _caller(role: Role) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role,
                     permissions=frozenset(ROLE_PERMISSIONS[role]))


@pytest.mark.parametrize("role", [Role.TEACHER, Role.STAFF, Role.ACCOUNTANT, Role.HR,
                                  Role.PARENT, Role.STUDENT])
def test_only_the_principal_sends(role):
    with pytest.raises(ForbiddenError):
        asyncio.run(outbound._send(principal=_caller(role)))


@pytest.mark.parametrize("role", [Role.PRINCIPAL, Role.SUPERADMIN])
def test_the_principal_and_the_platform_admin_send(role):
    assert asyncio.run(outbound._send(principal=_caller(role))).role is role


def test_both_send_routes_use_that_guard():
    for path in ("/api/comm/outbound", "/api/comm/outbound/prospects"):
        route = next(r for r in outbound.router.routes if r.path == path and "POST" in r.methods)
        assert outbound._send in [d.call for d in route.dependant.dependencies], path


def test_the_message_body_is_capped():
    assert OutboundSend(channel="sms", body="x" * OUTBOUND_BODY_MAX).body
    with pytest.raises(PydanticError, match="too long"):
        OutboundSend(channel="sms", body="x" * (OUTBOUND_BODY_MAX + 1))


class _SendDB:
    def add(self, row):
        self.row = row

    async def flush(self):
        pass

    async def refresh(self, row):
        from datetime import UTC, datetime

        row.id = uuid.uuid4()
        row.created_at = datetime.now(UTC)


def _audited(monkeypatch) -> list[dict]:
    seen: list[dict] = []

    async def audit(_db, **kw):
        seen.append(kw)

    monkeypatch.setattr(outbound, "record_audit", audit)
    monkeypatch.setattr(outbound, "active_school_id", lambda p: SCHOOL)
    monkeypatch.setattr(outbound.channels, "email_enabled", lambda: False)
    monkeypatch.setattr(outbound.channels, "sms_enabled", lambda: False)
    return seen


def test_every_send_is_audited(monkeypatch):
    seen = _audited(monkeypatch)

    async def recipients(*_a):
        return ["u1", "u2"]

    async def notify(_db, **_k):
        return 2

    async def allows(*_a):
        return True

    monkeypatch.setattr(outbound, "_recipients", recipients)
    monkeypatch.setattr(outbound, "notify_users", notify)
    monkeypatch.setattr(outbound, "_event_allows", allows)
    boss = _caller(Role.PRINCIPAL)
    out = asyncio.run(outbound.send_message(
        OutboundSend(channel="app", audience_type="school", audience_label="Whole school",
                     body="School closed tomorrow"),
        principal=boss, db=_SendDB()))
    assert len(seen) == 1
    assert seen[0]["action"] == "outbound.send" and seen[0]["actor_user_id"] == boss.user_id
    assert str(seen[0]["entity_id"]) == out.id and "Whole school" in seen[0]["summary"]


def test_every_send_to_prospects_is_audited(monkeypatch):
    seen = _audited(monkeypatch)
    enquiry = NS(id=str(uuid.uuid4()), applicant_name="Ravi", parent_name="Mrs K",
                 class_applied="6", phone="9876543210", email=None, extra={})

    class _Res:
        def __init__(self, rows):
            self.rows = rows

        def all(self):
            return self.rows

        def scalar_one_or_none(self):
            return "Green Valley"

    class _Db(_SendDB):
        def __init__(self):
            self.results = [[enquiry], []]

        async def execute(self, *_a, **_k):
            return _Res(self.results.pop(0))

    asyncio.run(outbound.send_to_prospects(
        outbound.ProspectSend(application_ids=[enquiry.id], channel="sms", body="Admissions open"),
        principal=_caller(Role.PRINCIPAL), db=_Db()))
    assert len(seen) == 1 and seen[0]["action"] == "outbound.send"
