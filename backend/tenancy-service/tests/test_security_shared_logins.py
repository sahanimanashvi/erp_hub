"""Security regression: a school can't take over a login it does not own.

The account-takeover chain found in review: a principal (or the public demo
school's principal) typed another person's email into "Set password" / Invite,
the route added that login to the school and then reset its password, so the
school could sign in as anyone — another school's principal, a shared parent,
the super admin. These tests pin the tenancy side of the fix; auth-service
(tests/test_login_owner.py there) makes the final ownership decision.
"""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from app.api.routes import memberships as mroutes
from app.api.routes import schools as sroutes
from skolar_common.exceptions import ConflictError, ForbiddenError

SCHOOL = uuid.uuid4()
PRINCIPAL = SimpleNamespace(user_id=uuid.uuid4(), school_id=SCHOOL, role="principal",
                            is_superadmin=False)
SUPER = SimpleNamespace(user_id=uuid.uuid4(), school_id=None, role="superadmin",
                        is_superadmin=True)


@pytest.fixture
def auth_state(monkeypatch):
    state = {"existed": True, "user_id": str(uuid.uuid4()), "membership": None,
             "set": [], "created_members": []}

    class _Auth:
        def __init__(self, _settings):
            pass

        async def create_user(self, *, email, password, full_name, school_id=None):
            state["create_school"] = school_id
            return {"id": state["user_id"], "existed": state["existed"]}

        async def set_password(self, **kw):
            state["set"].append(kw)
            return False

    class _Members:
        def __init__(self, _db):
            pass

        async def get_for_user_school(self, *, user_id, school_id, **_kw):
            return state["membership"]

        async def create(self, **kw):
            state["created_members"].append(kw)
            return SimpleNamespace(id=uuid.uuid4(), role=kw.get("role"), **{
                k: v for k, v in kw.items() if k != "role"})

        async def get(self, _id):
            return state["membership"]

    class _Schools:
        def __init__(self, _db):
            pass

        async def get(self, _id):
            return SimpleNamespace(name="Green Valley", slug="green-valley")

    class _Activity:
        def __init__(self, _db):
            pass

        async def record(self, **_kw):
            return None

    async def _log(*_a, **_k):
        return None

    async def _logins(_db, ids):
        return {str(i): {"email": "person@example.com"} for i in ids}

    for mod in (sroutes, mroutes):
        monkeypatch.setattr(mod, "AuthClient", _Auth)
        monkeypatch.setattr(mod, "MembershipRepository", _Members)
        monkeypatch.setattr(mod, "SchoolRepository", _Schools)
        monkeypatch.setattr(mod, "assert_school_admin", lambda _p, _s: None)
    monkeypatch.setattr(sroutes, "_log", _log)
    monkeypatch.setattr(mroutes, "ActivityLogRepository", _Activity)
    monkeypatch.setattr(mroutes, "_logins", _logins)
    monkeypatch.setattr(mroutes, "_rich", lambda m, login, temp_password=None: {
        "temp_password": temp_password})
    return state


# --- Set password (Login Details) -----------------------------------------------

async def test_set_password_refuses_a_login_from_outside_this_school(auth_state):
    """The takeover itself: an email that already has a login elsewhere."""
    auth_state["existed"], auth_state["membership"] = True, None
    body = sroutes.MemberPasswordSet(email="principal@other-school.example.com",
                                     password="Attacker1!")
    with pytest.raises(ForbiddenError, match="outside your school"):
        await sroutes.set_member_password(body, PRINCIPAL, None)
    assert auth_state["set"] == []
    assert auth_state["created_members"] == []


async def test_set_password_on_a_member_asks_auth_as_this_school(auth_state):
    auth_state["existed"] = True
    auth_state["membership"] = SimpleNamespace(role="teacher")
    body = sroutes.MemberPasswordSet(email="teacher@example.com", password="NewPass1!")
    await sroutes.set_member_password(body, PRINCIPAL, None)
    (kw,) = auth_state["set"]
    assert kw["school_id"] == str(SCHOOL)
    assert kw["user_id"] == auth_state["user_id"]
    assert not kw.get("platform")


# --- Invite -----------------------------------------------------------------------

async def test_a_school_cannot_invite_by_raw_login_id(auth_state):
    body = mroutes.RbacMemberCreate(user_id=str(uuid.uuid4()), role="teacher")
    with pytest.raises(ForbiddenError, match="by email"):
        await mroutes.invite_rbac_member(str(SCHOOL), body, PRINCIPAL, None)
    assert auth_state["created_members"] == []


async def test_inviting_an_existing_login_does_not_reset_its_password(auth_state):
    auth_state["existed"], auth_state["membership"] = True, None
    body = mroutes.RbacMemberCreate(email="someone@example.com", role="teacher")
    out = await mroutes.invite_rbac_member(str(SCHOOL), body, PRINCIPAL, None)
    assert auth_state["set"] == []
    assert out["temp_password"] is None


async def test_inviting_a_new_person_issues_the_login_from_this_school(auth_state):
    auth_state["existed"], auth_state["membership"] = False, None
    body = mroutes.RbacMemberCreate(email="new@example.com", role="teacher", password="Temp1234!")
    out = await mroutes.invite_rbac_member(str(SCHOOL), body, PRINCIPAL, None)
    assert auth_state["create_school"] == str(SCHOOL)
    (kw,) = auth_state["set"]
    assert kw["school_id"] == str(SCHOOL) and not kw.get("platform")
    assert out["temp_password"] == "Temp1234!"


async def test_a_second_invite_for_a_member_is_a_conflict(auth_state):
    auth_state["membership"] = SimpleNamespace(role="teacher")
    body = mroutes.RbacMemberCreate(email="someone@example.com", role="teacher")
    with pytest.raises(ConflictError):
        await mroutes.invite_rbac_member(str(SCHOOL), body, PRINCIPAL, None)
    assert auth_state["set"] == []


# --- Re-send invite -----------------------------------------------------------------

def _membership():
    return SimpleNamespace(id=uuid.uuid4(), user_id=uuid.uuid4(), school_id=SCHOOL,
                           role="teacher", status="invited")


async def test_resend_invite_from_a_school_asks_as_that_school(auth_state):
    auth_state["membership"] = _membership()
    await mroutes.reset_invite(str(auth_state["membership"].id), PRINCIPAL, None)
    (kw,) = auth_state["set"]
    assert kw["school_id"] == str(SCHOOL)
    assert kw["platform"] is False
    assert kw["user_id"] == str(auth_state["membership"].user_id)


async def test_resend_invite_from_the_platform_asks_as_the_platform(auth_state):
    auth_state["membership"] = _membership()
    await mroutes.reset_invite(str(auth_state["membership"].id), SUPER, None)
    (kw,) = auth_state["set"]
    assert kw["platform"] is True
    assert kw["school_id"] is None
