"""Security/audit regression: the platform entering a school is on the record.

The super admin can switch into any school and act there, and nothing was
written when they did. Each entry (and any switch inside a borrowed session)
now goes on the platform activity log.
"""
from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from app.api.routes import context as ctx

SCHOOL = str(uuid.uuid4())


@pytest.fixture
def recorded(monkeypatch):
    out: list[dict] = []

    class _Svc:
        def __init__(self, *a, **k):
            pass

        async def switch(self, **kw):
            return "token", kw.get("role") or "principal", 900

    class _Log:
        def __init__(self, db):
            pass

        async def record(self, **kw):
            out.append(kw)

    monkeypatch.setattr(ctx, "ContextService", _Svc)
    monkeypatch.setattr(ctx, "ActivityLogRepository", _Log)
    monkeypatch.setattr(ctx, "MembershipRepository", lambda db: None)
    monkeypatch.setattr(ctx, "SchoolRepository", lambda db: None)
    monkeypatch.setattr(ctx, "_office_loader", lambda *a: None)
    monkeypatch.setattr(ctx, "get_settings", lambda: None)

    async def _login(_db, uid):
        # The switch re-reads the login; here it is active and may be an admin.
        return {"id": uid, "is_active": True, "is_superadmin": True}

    monkeypatch.setattr(ctx, "_login_of", _login)
    return out


def _who(*, superadmin=False, impersonator=None):
    return SimpleNamespace(user_id=str(uuid.uuid4()), email="x@example.com", school_id=None,
                           is_superadmin=superadmin, impersonator=impersonator,
                           expires_at=None)


async def _switch(principal):
    body = SimpleNamespace(school_id=SCHOOL, role="principal")
    return await ctx.switch_context(body, principal, db=None)


@pytest.mark.asyncio
async def test_the_super_admin_entering_a_school_is_logged(recorded) -> None:
    who = _who(superadmin=True)
    await _switch(who)
    (entry,) = recorded
    assert entry["action"] == "platform.school_entered"
    assert entry["actor_user_id"] == who.user_id
    assert entry["target_id"] == SCHOOL and entry["detail"]["school_id"] == SCHOOL


@pytest.mark.asyncio
async def test_a_switch_inside_a_borrowed_session_names_the_impersonator(recorded) -> None:
    boss = str(uuid.uuid4())
    who = _who(impersonator=boss)
    await _switch(who)
    (entry,) = recorded
    assert entry["actor_user_id"] == boss and entry["detail"]["as_user_id"] == who.user_id


@pytest.mark.asyncio
async def test_a_member_switching_between_their_own_schools_is_not_logged(recorded) -> None:
    await _switch(_who())
    assert recorded == []
