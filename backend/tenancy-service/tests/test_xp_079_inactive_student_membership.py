"""XP-079: a student marked inactive is not reopened from the Members page.

Marking a student inactive sets their student membership to ``inactive``
(erp-service app/student_access.py). Setting it straight back to ``active`` here
would let a child the Students page still shows as inactive sign in again, so
only Mark active on the Students page reopens it.
"""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from app.api.routes import memberships as routes
from skolar_common.exceptions import AppError

PRINCIPAL = SimpleNamespace(user_id=str(uuid.uuid4()))


class _DB:
    async def flush(self):
        return None

    async def refresh(self, *_a, **_kw):
        return None


@pytest.fixture
def member(monkeypatch):
    row = SimpleNamespace(
        id=uuid.uuid4(), user_id=uuid.uuid4(), school_id=uuid.uuid4(), role="student", status="inactive",
    )

    class _Repo:
        def __init__(self, db):
            pass

        async def get(self, _id):
            return row

    class _Log:
        def __init__(self, db):
            pass

        async def record(self, **_kw):
            return None

    async def no_logins(_db, _ids):
        return {}

    monkeypatch.setattr(routes, "MembershipRepository", _Repo)
    monkeypatch.setattr(routes, "ActivityLogRepository", _Log)
    monkeypatch.setattr(routes, "assert_school_admin", lambda _p, _s: None)
    monkeypatch.setattr(routes, "_logins", no_logins)
    monkeypatch.setattr(routes, "_rich", lambda m, _login: m)
    return row


async def test_an_inactive_student_is_not_reactivated_here(member):
    with pytest.raises(AppError, match="Mark them active on the Students page"):
        await routes.update_membership(str(member.id), routes.RbacMemberUpdate(status="active"), PRINCIPAL, _DB())
    assert member.status == "inactive"


async def test_its_own_status_can_be_saved_again(member):
    """Editing another detail on the Members page sends the status it already has."""
    out = await routes.update_membership(str(member.id), routes.RbacMemberUpdate(status="inactive"), PRINCIPAL, _DB())
    assert out.status == "inactive"


async def test_a_suspended_member_is_still_reactivated(member):
    member.status = "suspended"
    out = await routes.update_membership(str(member.id), routes.RbacMemberUpdate(status="active"), PRINCIPAL, _DB())
    assert out.status == "active"
