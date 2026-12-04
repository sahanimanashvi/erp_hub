"""A session tied to one school's address enters that school only.

Someone who belongs to two schools and signs in at Green Valley's address gets a
session that can switch into Green Valley and nowhere else, and every token made
from it (the school switch, "Log in as") carries the tie on.
"""

from __future__ import annotations

import uuid

import pytest
from app.services.tenancy_service import ContextService
from app.settings import get_settings
from skolar_common.auth import principal_from_claims
from skolar_common.security import decode_token
from skolar_common.sites import WrongSiteError, tie_of


def _claims(token):
    s = get_settings()
    return decode_token(token, secret=s.jwt_secret_key, algorithms=[s.jwt_algorithm])


async def _two_schools(schools, memberships):
    gv = await schools.create(name="Green Valley", slug="green-valley", status="active")
    bh = await schools.create(name="Blue Hills", slug="blue-hills", status="active")
    uid = str(uuid.uuid4())
    for s in (gv, bh):
        await memberships.create(user_id=uuid.UUID(uid), school_id=s.id, role="principal")
    return gv, bh, uid


async def test_tied_session_switches_into_its_own_school_and_keeps_the_tie(schools, memberships):
    gv, _, uid = await _two_schools(schools, memberships)
    tie = {"bnd": str(gv.id), "site": "green-valley"}
    token, role, _ = await ContextService(memberships, get_settings()).switch(
        user_id=uid, school_id=str(gv.id), schools=schools, tie=tie,
    )
    claims = _claims(token)
    assert role == "principal" and claims["sch"] == str(gv.id)
    assert claims["bnd"] == str(gv.id) and claims["site"] == "green-valley"
    # And the next step reads it back off the token.
    assert tie_of(principal_from_claims(claims)) == tie


async def test_tied_session_cannot_enter_another_school(schools, memberships):
    gv, bh, uid = await _two_schools(schools, memberships)
    with pytest.raises(WrongSiteError):
        await ContextService(memberships, get_settings()).switch(
            user_id=uid, school_id=str(bh.id), schools=schools,
            tie={"bnd": str(gv.id), "site": "green-valley"},
        )
    # The same person, untied, still may.
    token, _, _ = await ContextService(memberships, get_settings()).switch(
        user_id=uid, school_id=str(bh.id), schools=schools,
    )
    assert "bnd" not in _claims(token)


async def _none_elsewhere() -> int:
    return 0


async def test_log_in_as_carries_the_tie(schools, memberships):
    gv, _, principal_id = await _two_schools(schools, memberships)
    teacher_id = str(uuid.uuid4())
    await memberships.create(user_id=uuid.UUID(teacher_id), school_id=gv.id, role="teacher")
    from skolar_common.rbac import Role

    token, _, _ = await ContextService(memberships, get_settings()).impersonate(
        actor_user_id=principal_id, actor_role=Role.PRINCIPAL, actor_email="p@gv.edu",
        school_id=str(gv.id), target_user_id=teacher_id,
        target_user={"id": teacher_id, "email": "t@gv.edu", "full_name": "T",
                     "is_active": True, "is_superadmin": False,
                     "managed_by_school_id": str(gv.id)},
        schools=schools, tie={"bnd": str(gv.id), "site": "green-valley"},
        other_schools=_none_elsewhere,
    )
    claims = _claims(token)
    assert claims["sub"] == teacher_id and claims["site"] == "green-valley"
