"""A staff member's Designation grant reaches their school token (module_access).

Ticking Fees or Transport for a teacher on Employee -> Designation used to change
nothing: the token carried the role's permissions only, so the principal-portal
pages those modules live on refused the teacher. The context switch (sign-in,
renewal) and "Log in as" now add what the grant gives - for employees only.
"""

from __future__ import annotations

import contextlib
import uuid

from app.services.tenancy_service import ContextService
from app.settings import get_settings
from skolar_common.rbac import ROLE_PERMISSIONS, Permission, Role
from skolar_common.security import decode_token

FEES = frozenset({Permission.FEE_MANAGE, Permission.FEE_READ, Permission.FEE_PAY})


def _perms(token: str) -> set[str]:
    s = get_settings()
    return set(decode_token(token, secret=s.jwt_secret_key, algorithms=[s.jwt_algorithm])["perms"])


def _loader(perms: frozenset[Permission], calls: list[Role]):
    async def load(role: Role) -> frozenset[Permission]:
        calls.append(role)
        return perms
    return load


async def _member(schools, memberships, role: str):
    school = await schools.create(name="Green Valley", slug=f"gv{uuid.uuid4().hex[:6]}")
    uid = str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(uid), school_id=school.id, role=role)
    return school, uid


async def test_a_teachers_office_grant_is_added_at_sign_in(schools, memberships):
    school, uid = await _member(schools, memberships, "teacher")
    calls: list[Role] = []
    token, role, _ = await ContextService(memberships, get_settings()).switch(
        user_id=uid, school_id=str(school.id), office=_loader(FEES, calls),
    )
    assert role == "teacher" and calls == [Role.TEACHER]
    perms = _perms(token)
    assert {p.value for p in FEES} <= perms
    # Still everything the role had.
    assert {p.value for p in ROLE_PERMISSIONS[Role.TEACHER]} <= perms


async def test_no_grant_leaves_the_role_as_it_was(schools, memberships):
    school, uid = await _member(schools, memberships, "teacher")
    token, _, _ = await ContextService(memberships, get_settings()).switch(
        user_id=uid, school_id=str(school.id), office=_loader(frozenset(), []),
    )
    assert _perms(token) == {p.value for p in ROLE_PERMISSIONS[Role.TEACHER]}


async def test_only_employees_get_office_permissions(schools, memberships):
    # A parent or student never reads the school's designation list, whatever it says.
    for role in ("parent", "student", "principal"):
        school, uid = await _member(schools, memberships, role)
        calls: list[Role] = []
        token, _, _ = await ContextService(memberships, get_settings()).switch(
            user_id=uid, school_id=str(school.id), office=_loader(FEES, calls),
        )
        assert calls == []
        assert _perms(token) == {p.value for p in ROLE_PERMISSIONS[Role(role)]}


async def test_the_grant_is_not_read_before_membership_is_confirmed(schools, memberships):
    school, _ = await _member(schools, memberships, "teacher")
    calls: list[Role] = []
    # The refusal itself is tested elsewhere; here only that nothing was read.
    with contextlib.suppress(Exception):
        await ContextService(memberships, get_settings()).switch(
            user_id=str(uuid.uuid4()), school_id=str(school.id), office=_loader(FEES, calls),
        )
    assert calls == []


async def _none_elsewhere() -> int:
    return 0


async def test_log_in_as_shows_the_teacher_with_their_office_modules(schools, memberships):
    school = await schools.create(name="Green Valley", slug="gvx")
    principal_id, teacher_id = str(uuid.uuid4()), str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(principal_id), school_id=school.id, role="principal")
    await memberships.create(user_id=uuid.UUID(teacher_id), school_id=school.id, role="teacher")
    token, _, _ = await ContextService(memberships, get_settings()).impersonate(
        actor_user_id=principal_id, actor_role=Role.PRINCIPAL, actor_email="p@school.edu",
        school_id=str(school.id), target_user_id=teacher_id,
        target_user={"id": teacher_id, "email": "t@school.edu",
                     "is_active": True, "is_superadmin": False,
                     "managed_by_school_id": str(school.id)},
        schools=schools, office=_loader(FEES, []), other_schools=_none_elsewhere,
    )
    assert {p.value for p in FEES} <= _perms(token)
