"""GAPS S3: only the super admin changes a school's plan or status.

A principal is a school admin and may PATCH their own school's profile; the plan
(what the school pays for) and the status (whether anyone can sign in) are not
theirs. Exercised against the route handler with an in-memory school.
"""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from app.api.routes import schools as routes
from app.schemas import SchoolUpdate
from skolar_common.exceptions import ForbiddenError
from skolar_common.rbac import Principal, Role

SCHOOL = str(uuid.uuid4())


class _DB:
    async def flush(self):
        return None


@pytest.fixture
def school(monkeypatch):
    row = SimpleNamespace(
        id=uuid.UUID(SCHOOL), name="Green Valley", slug="gv", status="active", plan="basic",
        phone=None, city=None, address=None, institution_type="school",
    )

    class _Repo:
        def __init__(self, db):
            pass

        async def get(self, _id):
            return row

    async def _nolog(*a, **k):
        return None

    monkeypatch.setattr(routes, "SchoolRepository", _Repo)
    monkeypatch.setattr(routes, "_log", _nolog)
    monkeypatch.setattr(routes, "assert_school_admin", lambda p, s: None)
    return row


PRINCIPAL = Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.PRINCIPAL)
SUPER = Principal(user_id=str(uuid.uuid4()), role=Role.SUPERADMIN)


@pytest.mark.parametrize("body", [{"plan": "enterprise"}, {"status": "suspended"}, {"status": "archived"}])
async def test_principal_cannot_change_plan_or_status(school, body):
    with pytest.raises(ForbiddenError):
        await routes.update_school(SCHOOL, SchoolUpdate(**body), principal=PRINCIPAL, db=_DB())
    assert (school.plan, school.status) == ("basic", "active")


async def test_principal_may_rename_and_resend_current_values(school):
    await routes.update_school(
        SCHOOL, SchoolUpdate(name="Green Valley Sr Sec", plan="basic", status="active"),
        principal=PRINCIPAL, db=_DB(),
    )
    assert school.name == "Green Valley Sr Sec"


async def test_super_admin_changes_plan_and_status(school):
    await routes.update_school(
        SCHOOL, SchoolUpdate(plan="enterprise", status="suspended"), principal=SUPER, db=_DB(),
    )
    assert (school.plan, school.status) == ("enterprise", "suspended")
