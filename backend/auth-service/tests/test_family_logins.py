"""Security regression: Student and Parent Logins can't take over a staff login.

The office's Student Logins (and Parent Logins) screen took any email. Typed
with the principal's address, /internal/users answered "existed" and handed
back the principal's login, the pupil was linked to it, and "Generate new
password" then reset it by id. login_owner only asked whether this school
issued the login and no other school uses it, and the school DID issue its own
principal's login. Any office employee with an ERP_MANAGE module could sign in
as the principal.

Now erp says the login is a family's (``family_only``), and auth refuses an
existing login, or a reset of one, that holds any role but student and parent,
in any school and any status, or that is a platform admin's.
"""

from __future__ import annotations

import asyncio
import uuid
from contextlib import asynccontextmanager

import pytest
from app import login_owner
from fastapi.testclient import TestClient

from tests.conftest import FakeUser
from tests.test_login_owner import _Repo

SCHOOL_A = uuid.uuid4()

# login id -> every role it holds, in any school and status
_ROLES: dict[str, set[str]] = {}


@pytest.fixture
def env(monkeypatch):
    import app.main as main
    from app.api import deps
    from app.api.routes import internal

    principal = FakeUser(email="principal@a.example.com", managed_by_school_id=SCHOOL_A)
    parent = FakeUser(email="parent@a.example.com", managed_by_school_id=SCHOOL_A)
    pupil = FakeUser(email="pupil@a.example.com", managed_by_school_id=SCHOOL_A)
    teacher_parent = FakeUser(email="teacher@a.example.com", managed_by_school_id=SCHOOL_A)
    admin = FakeUser(email="root@example.com", is_superadmin=True)
    _Repo.users = {str(u.id): u for u in (principal, parent, pupil, teacher_parent, admin)}
    _Repo.passwords = {}
    _ROLES.clear()
    _ROLES[str(principal.id)] = {"principal"}
    _ROLES[str(parent.id)] = {"parent"}
    _ROLES[str(pupil.id)] = {"student"}
    _ROLES[str(teacher_parent.id)] = {"teacher", "parent"}

    async def _no_other_school(_factory, _user_id, _school_id):
        return 0

    async def _outside(_factory, user_id, allowed):
        return len(_ROLES.get(str(user_id), set()) - set(allowed))

    monkeypatch.setattr(internal, "UserRepository", _Repo)
    monkeypatch.setattr(internal, "get_session_factory", lambda: None)
    monkeypatch.setattr(login_owner, "other_school_count", _no_other_school)
    monkeypatch.setattr(login_owner, "roles_outside", _outside)

    class _Tokens:  # a reset signs the login out: nothing to revoke here
        def __init__(self, _session) -> None:
            pass

        async def revoke_all_for_user(self, _user_id) -> None:
            pass

    async def _end_sessions(_redis, _user_id) -> None:
        pass

    monkeypatch.setattr(internal, "RefreshTokenRepository", _Tokens)
    monkeypatch.setattr(internal, "end_sessions", _end_sessions)
    monkeypatch.setattr(internal, "get_redis", lambda: None)

    async def _no_session():
        yield None

    main.app.dependency_overrides[deps.get_session] = _no_session
    token = internal.get_settings().internal_service_token
    with TestClient(main.app) as c:
        c.headers.update({"X-Internal-Token": token})
        yield c, {"principal": principal, "parent": parent, "pupil": pupil,
                  "teacher_parent": teacher_parent, "admin": admin}
    main.app.dependency_overrides.clear()


def _create(c, email, *, family_only=True):
    return c.post("/internal/users", json={
        "email": email, "password": "Attacker-Chosen-1", "school_id": str(SCHOOL_A),
        "family_only": family_only,
    })


def _reset(c, user, *, family_only=True):
    return c.post("/internal/users/set-password", json={
        "user_id": str(user.id), "password": "Attacker-Chosen-1",
        "school_id": str(SCHOOL_A), "family_only": family_only,
    })


# --- create -------------------------------------------------------------------

def test_a_student_login_is_not_handed_the_principals_login(env) -> None:
    c, u = env
    r = _create(c, "principal@a.example.com")
    assert r.status_code == 409
    assert "staff" in r.json()["error"]["message"]


@pytest.mark.parametrize("who", ["teacher_parent", "admin"])
def test_nor_any_staff_login_or_a_platform_admins(env, who) -> None:
    c, u = env
    assert _create(c, u[who].email).status_code == 409


@pytest.mark.parametrize("who", ["parent", "pupil"])
def test_a_family_login_is_still_shared(env, who) -> None:
    """A parent with children at two schools keeps one login."""
    c, u = env
    r = _create(c, u[who].email)
    assert r.status_code == 200, r.text
    assert r.json() == {"id": str(u[who].id), "email": u[who].email, "existed": True}


def test_a_new_family_login_is_created(env) -> None:
    c, _u = env
    r = _create(c, "new.parent@a.example.com")
    assert r.status_code == 200 and r.json()["existed"] is False


def test_staff_provisioning_still_gets_an_existing_login_back(env) -> None:
    """tenancy's member provisioning does not say family_only and is unchanged."""
    c, u = env
    r = _create(c, "principal@a.example.com", family_only=False)
    assert r.status_code == 200 and r.json()["existed"] is True


# --- set-password ---------------------------------------------------------------

def test_a_family_reset_cannot_reach_the_principals_login(env) -> None:
    c, u = env
    r = _reset(c, u["principal"])
    assert r.status_code == 403
    assert "Forgot password" in r.json()["error"]["message"]
    assert str(u["principal"].id) not in _Repo.passwords


def test_nor_a_login_that_is_also_a_teachers(env) -> None:
    c, u = env
    assert _reset(c, u["teacher_parent"]).status_code == 403
    assert str(u["teacher_parent"].id) not in _Repo.passwords


@pytest.mark.parametrize("who", ["parent", "pupil"])
def test_a_family_login_is_still_reset(env, who) -> None:
    c, u = env
    assert _reset(c, u[who]).status_code == 200
    assert str(u[who].id) in _Repo.passwords


# --- the membership question itself ----------------------------------------------

def test_roles_are_read_across_every_school_and_status(monkeypatch) -> None:
    seen: dict = {}

    class _S:
        async def scalar(self, stmt, params):
            seen["sql"], seen["params"] = " ".join(str(stmt).split()), params
            return 1

    @asynccontextmanager
    async def _session(_factory, **kw):
        seen["kw"] = kw
        yield _S()

    monkeypatch.setattr(login_owner, "tenant_session", _session)
    uid = uuid.uuid4()
    n = asyncio.run(login_owner.roles_outside(None, uid, login_owner.FAMILY_ROLES))
    assert n == 1
    assert seen["kw"] == {"bypass_rls": True}
    assert "school_id" not in seen["sql"] and "status" not in seen["sql"]
    assert "role <> ALL" in seen["sql"]
    assert seen["params"] == {"u": str(uid), "roles": ["student", "parent"]}
