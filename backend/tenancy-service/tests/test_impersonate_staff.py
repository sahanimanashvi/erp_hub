""""Log in as": the principal opening a staff member's portal (ContextService.impersonate).

The token is a credential for somebody else, so every refusal below is the rule
that keeps the button from being a way around the school's own access control.
"""

from __future__ import annotations

import time
import uuid

import pytest
from app.services.tenancy_service import IMPERSONATION_MINUTES, ContextService
from app.settings import get_settings
from skolar_common.exceptions import ForbiddenError, NotFoundError
from skolar_common.rbac import ROLE_PERMISSIONS, Role
from skolar_common.security import decode_token


def _login(uid: str, **over) -> dict:
    return {"id": uid, "email": "meera@school.edu", "full_name": "Meera Iyer",
            "is_active": True, "is_superadmin": False, **over}


async def _no_other_school() -> int:
    return 0


async def _setup(schools, memberships, *, role="teacher", school_status="active"):
    school = await schools.create(name="Green Valley", slug="gv", status=school_status)
    principal_id, teacher_id = str(uuid.uuid4()), str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(principal_id), school_id=school.id, role="principal")
    await memberships.create(user_id=uuid.UUID(teacher_id), school_id=school.id, role=role)
    return school, principal_id, teacher_id


async def _open(
    memberships, schools, school, actor, target, *,
    actor_role=Role.PRINCIPAL, login=None, school_id=None,
):
    # A login this school issued and no other school uses (the "Log in as"
    # ownership rule; test_security_login_as_ownership.py covers the others).
    return await ContextService(memberships, get_settings()).impersonate(
        actor_user_id=actor, actor_role=actor_role, actor_email="principal@school.edu",
        school_id=str(school_id or school.id), target_user_id=target,
        target_user=(_login(target, managed_by_school_id=str(school.id))
                     if login is None else login),
        schools=schools, other_schools=_no_other_school,
    )


async def test_the_principal_gets_the_teachers_own_session(schools, memberships):
    school, principal_id, teacher_id = await _setup(schools, memberships)
    before = int(time.time())
    token, membership, ttl = await _open(memberships, schools, school, principal_id, teacher_id)

    s = get_settings()
    claims = decode_token(token, secret=s.jwt_secret_key, algorithms=[s.jwt_algorithm])
    assert claims["sub"] == teacher_id
    assert claims["sch"] == str(school.id)
    assert claims["role"] == "teacher"
    # The teacher's permissions, not the principal's.
    assert set(claims["perms"]) == {p.value for p in ROLE_PERMISSIONS[Role.TEACHER]}
    assert claims["email"] == "meera@school.edu"
    # Who opened it travels with it.
    assert claims["imp"] == principal_id
    assert claims["imp_email"] == "principal@school.edu"
    assert ttl == IMPERSONATION_MINUTES * 60
    assert claims["exp"] <= before + IMPERSONATION_MINUTES * 60 + 5
    assert membership.role == "teacher"


@pytest.mark.parametrize("role", ["accountant", "hr", "staff"])
async def test_other_staff_logins_can_be_opened(schools, memberships, role):
    school, principal_id, staff_id = await _setup(schools, memberships, role=role)
    _, membership, _ = await _open(memberships, schools, school, principal_id, staff_id)
    assert membership.role == role


@pytest.mark.parametrize("caller", [Role.TEACHER, Role.ACCOUNTANT, Role.HR, None])
async def test_only_the_principal_may_ask(schools, memberships, caller):
    school, principal_id, teacher_id = await _setup(schools, memberships)
    with pytest.raises(ForbiddenError):
        await _open(memberships, schools, school, principal_id, teacher_id, actor_role=caller)


async def test_not_ones_own_account(schools, memberships):
    school, principal_id, _ = await _setup(schools, memberships)
    with pytest.raises(ForbiddenError):
        await _open(memberships, schools, school, principal_id, principal_id)


async def test_never_another_principal(schools, memberships):
    school, principal_id, other_id = await _setup(schools, memberships, role="principal")
    with pytest.raises(ForbiddenError):
        await _open(memberships, schools, school, principal_id, other_id)


async def test_never_a_student_or_parent(schools, memberships):
    for role in ("student", "parent"):
        school = await schools.create(name=f"S {role}", slug=f"s-{role}")
        principal_id, target = str(uuid.uuid4()), str(uuid.uuid4())
        await memberships.create(user_id=uuid.UUID(target), school_id=school.id, role=role)
        with pytest.raises(ForbiddenError):
            await _open(memberships, schools, school, principal_id, target)


async def test_not_staff_of_another_school(schools, memberships):
    school, principal_id, _ = await _setup(schools, memberships)
    other = await schools.create(name="Elsewhere", slug="elsewhere")
    stranger = str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(stranger), school_id=other.id, role="teacher")
    with pytest.raises(ForbiddenError):
        await _open(memberships, schools, school, principal_id, stranger)


async def test_not_a_suspended_membership(schools, memberships):
    school, principal_id, teacher_id = await _setup(schools, memberships)
    for m in await memberships.list_for_user(uuid.UUID(teacher_id)):
        m.status = "suspended"
    with pytest.raises(ForbiddenError):
        await _open(memberships, schools, school, principal_id, teacher_id)


async def test_not_a_deactivated_or_missing_login(schools, memberships):
    school, principal_id, teacher_id = await _setup(schools, memberships)
    with pytest.raises(NotFoundError):
        await _open(memberships, schools, school, principal_id, teacher_id,
                    login=_login(teacher_id, is_active=False))
    with pytest.raises(NotFoundError):
        await ContextService(memberships, get_settings()).impersonate(
            actor_user_id=principal_id, actor_role=Role.PRINCIPAL, actor_email=None,
            school_id=str(school.id), target_user_id=teacher_id, target_user=None, schools=schools,
        )


async def test_never_a_platform_superadmin(schools, memberships):
    school, principal_id, teacher_id = await _setup(schools, memberships)
    with pytest.raises(ForbiddenError):
        await _open(memberships, schools, school, principal_id, teacher_id,
                    login=_login(teacher_id, is_superadmin=True))


@pytest.mark.parametrize("closed", ["suspended", "archived"])
async def test_not_in_a_closed_school(schools, memberships, closed):
    school, principal_id, teacher_id = await _setup(schools, memberships, school_status=closed)
    with pytest.raises(ForbiddenError):
        await _open(memberships, schools, school, principal_id, teacher_id)


async def test_needs_a_school_context(schools, memberships):
    school, principal_id, teacher_id = await _setup(schools, memberships)
    with pytest.raises(ForbiddenError):
        await ContextService(memberships, get_settings()).impersonate(
            actor_user_id=principal_id, actor_role=Role.PRINCIPAL, actor_email=None,
            school_id=None, target_user_id=teacher_id, target_user=_login(teacher_id),
            schools=schools,
        )


async def test_an_opened_session_cannot_be_exchanged_for_a_fresh_token(schools, memberships):
    """Context switch refuses a "Log in as" token: a token minted from it would
    drop the mark and restart the clock, renewing the visit indefinitely."""
    from skolar_common.auth import principal_from_claims

    school, principal_id, teacher_id = await _setup(schools, memberships)
    token, _, _ = await _open(memberships, schools, school, principal_id, teacher_id)
    s = get_settings()
    claims = decode_token(token, secret=s.jwt_secret_key, algorithms=[s.jwt_algorithm])
    caller = principal_from_claims(claims)
    assert caller.impersonator == principal_id
    assert caller.user_id == teacher_id and caller.role is Role.TEACHER

    with pytest.raises(ForbiddenError):
        await ContextService(memberships, get_settings()).switch(
            user_id=caller.user_id, school_id=str(school.id), email=caller.email,
            schools=schools, impersonator=caller.impersonator,
        )
    # An ordinary token for the same teacher still switches.
    ok, _, _ = await ContextService(memberships, get_settings()).switch(
        user_id=teacher_id, school_id=str(school.id), schools=schools,
    )
    assert ok


async def test_from_the_students_list_only_a_student_login_opens(schools, memberships):
    """The Students list opens the student portal: a student membership, and
    nothing else, even for a login that also holds a staff role."""
    from app.services.tenancy_service import STUDENT_ROLES

    school, principal_id, student_id = await _setup(schools, memberships, role="student")
    token, membership, _ = await _open_as(
        memberships, schools, school, principal_id, student_id, STUDENT_ROLES,
    )
    s = get_settings()
    claims = decode_token(token, secret=s.jwt_secret_key, algorithms=[s.jwt_algorithm])
    assert claims["role"] == "student" and membership.role == "student"
    assert claims["imp"] == principal_id

    _, _, teacher_id = await _setup(schools, memberships, role="teacher")
    with pytest.raises(ForbiddenError):
        await _open_as(memberships, schools, school, principal_id, teacher_id, STUDENT_ROLES)
    # And the staff list never opens a student.
    with pytest.raises(ForbiddenError):
        await _open(memberships, schools, school, principal_id, student_id)


async def _open_as(memberships, schools, school, actor, target, roles):
    return await ContextService(memberships, get_settings()).impersonate(
        actor_user_id=actor, actor_role=Role.PRINCIPAL, actor_email="principal@school.edu",
        school_id=str(school.id), target_user_id=target,
        target_user=_login(target, managed_by_school_id=str(school.id)),
        schools=schools, allowed_roles=roles, other_schools=_no_other_school,
    )
