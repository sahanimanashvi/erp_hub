"""Security regression: a principal can't pull someone's login in and "Log in as" it.

``POST /api/tenancy/schools/{id}/memberships`` took a raw ``user_id`` from a
principal, so any login on the platform could be made a teacher here; and "Log
in as" asked only for a teacher/staff membership at this school. Together: a
session as anyone (their name and email, their push devices, and a first
password set on a login that had none). Now a raw id is the platform's alone,
and "Log in as" opens only a login this school issued and no other school uses,
the rule auth-service applies to a password reset (app/login_owner.py).
"""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from app.api.routes import memberships as mroutes
from app.schemas import MembershipCreate
from app.services.tenancy_service import ContextService
from app.settings import get_settings
from skolar_common.exceptions import ForbiddenError
from skolar_common.rbac import Role


async def _teacher_here(schools, memberships):
    school = await schools.create(name="Green Valley", slug="gv")
    principal_id, teacher_id = str(uuid.uuid4()), str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(principal_id), school_id=school.id, role="principal")
    await memberships.create(user_id=uuid.UUID(teacher_id), school_id=school.id, role="teacher")
    return school, principal_id, teacher_id


async def _open(memberships, schools, school, actor, target, *, issued_by, elsewhere=0,
                actor_role=Role.PRINCIPAL):
    async def other_schools() -> int:
        return elsewhere

    return await ContextService(memberships, get_settings()).impersonate(
        actor_user_id=actor, actor_role=actor_role, actor_email="head@gv.edu",
        school_id=str(school.id), target_user_id=target,
        target_user={"id": target, "email": "someone@example.com", "is_active": True,
                     "is_superadmin": False, "managed_by_school_id": issued_by},
        schools=schools, other_schools=other_schools,
    )


async def test_a_login_another_school_issued_is_not_opened(schools, memberships):
    school, principal_id, teacher_id = await _teacher_here(schools, memberships)
    with pytest.raises(ForbiddenError, match="not created by your school"):
        await _open(memberships, schools, school, principal_id, teacher_id,
                    issued_by=str(uuid.uuid4()))


async def test_a_login_no_school_issued_is_not_opened(schools, memberships):
    """Self sign-ups and Google/Microsoft logins: their owner's, not a school's."""
    school, principal_id, teacher_id = await _teacher_here(schools, memberships)
    with pytest.raises(ForbiddenError, match="not created by your school"):
        await _open(memberships, schools, school, principal_id, teacher_id, issued_by=None)


async def test_a_login_shared_with_another_school_is_not_opened(schools, memberships):
    school, principal_id, teacher_id = await _teacher_here(schools, memberships)
    with pytest.raises(ForbiddenError, match="another school"):
        await _open(memberships, schools, school, principal_id, teacher_id,
                    issued_by=str(school.id), elsewhere=1)


async def test_without_the_cross_school_check_nothing_is_opened(schools, memberships):
    school, principal_id, teacher_id = await _teacher_here(schools, memberships)
    with pytest.raises(ForbiddenError):
        await ContextService(memberships, get_settings()).impersonate(
            actor_user_id=principal_id, actor_role=Role.PRINCIPAL, actor_email=None,
            school_id=str(school.id), target_user_id=teacher_id,
            target_user={"id": teacher_id, "is_active": True, "is_superadmin": False,
                         "managed_by_school_id": str(school.id)},
            schools=schools,
        )


async def test_the_schools_own_login_still_opens(schools, memberships):
    school, principal_id, teacher_id = await _teacher_here(schools, memberships)
    token, membership, _ = await _open(memberships, schools, school, principal_id, teacher_id,
                                       issued_by=str(school.id))
    assert token and membership.role == "teacher"


async def test_the_platform_may_open_any_staff_login(schools, memberships):
    """As it may reset any non-admin login (login_owner, platform=True)."""
    school, _, teacher_id = await _teacher_here(schools, memberships)
    token, _, _ = await _open(memberships, schools, school, str(uuid.uuid4()), teacher_id,
                              issued_by=None, elsewhere=2, actor_role=Role.SUPERADMIN)
    assert token


# --- Adding a member by raw login id ------------------------------------------

PRINCIPAL = SimpleNamespace(user_id=str(uuid.uuid4()), school_id=None, role=Role.PRINCIPAL,
                            is_superadmin=False)
SUPER = SimpleNamespace(user_id=str(uuid.uuid4()), school_id=None, role=Role.SUPERADMIN,
                        is_superadmin=True)


@pytest.fixture
def added(monkeypatch):
    out: list[dict] = []

    class _Svc:
        def __init__(self, *_a):
            pass

        async def add(self, *, school_id, data):
            out.append({"school_id": school_id, "user_id": data.user_id})
            return SimpleNamespace(id=uuid.uuid4(), user_id=data.user_id or uuid.uuid4(),
                                   school_id=school_id, role=data.role.value, status="active")

    monkeypatch.setattr(mroutes, "MembershipService", _Svc)
    monkeypatch.setattr(mroutes, "MembershipRepository", lambda _db: None)
    monkeypatch.setattr(mroutes, "SchoolRepository", lambda _db: None)
    monkeypatch.setattr(mroutes, "AuthClient", lambda _s: None)
    monkeypatch.setattr(mroutes, "assert_school_admin", lambda _p, _s: None)
    return out


async def test_a_principal_cannot_add_a_login_by_raw_id(added):
    school_id = str(uuid.uuid4())
    body = MembershipCreate(user_id=str(uuid.uuid4()), role=Role.TEACHER)
    with pytest.raises(ForbiddenError, match="by email"):
        await mroutes.add_member(school_id, body, PRINCIPAL, None)
    assert added == []


async def test_a_principal_still_adds_by_email_and_the_platform_by_id(added):
    school_id = str(uuid.uuid4())
    await mroutes.add_member(school_id, MembershipCreate(email="t@gv.edu", role=Role.TEACHER),
                             PRINCIPAL, None)
    raw = str(uuid.uuid4())
    await mroutes.add_member(school_id, MembershipCreate(user_id=raw, role=Role.TEACHER),
                             SUPER, None)
    assert [a["user_id"] for a in added] == [None, raw]
