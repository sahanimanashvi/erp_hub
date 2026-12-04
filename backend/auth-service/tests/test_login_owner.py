"""Security regression: one school can't take over or rename another's login.

Before app/login_owner.py, /internal/users/set-password reset ANY login by
email for any caller holding the internal token, and tenancy/erp passed
through whatever email a school typed. A school (or the public demo school's
principal) could set a password on another school's principal, a parent shared
by two schools, or any login on the platform, and then sign in as them.

Now every credential change names who asks (a school, or the platform) and
auth decides:
  * platform admin logins: never, from any caller;
  * a school: only a login it issued, and only while no other school uses it;
  * the platform (super-admin routes): any other login.
"""

from __future__ import annotations

import uuid

import pytest
from app import login_owner
from fastapi.testclient import TestClient

from tests.conftest import FakeUser

SCHOOL_A = uuid.uuid4()
SCHOOL_B = uuid.uuid4()


class _Repo:
    users: dict[str, FakeUser] = {}
    passwords: dict[str, str] = {}

    def __init__(self, _session) -> None:
        pass

    async def get_by_id(self, user_id):
        return self.users.get(str(uuid.UUID(str(user_id))))

    async def get_by_email(self, email):
        return next((u for u in self.users.values() if u.email == email.lower()), None)

    async def set_password(self, user, hashed):
        _Repo.passwords[str(user.id)] = hashed

    async def set_email(self, user, email):
        user.email = email.strip().lower()

    async def create(self, **kw):
        user = FakeUser(**kw)
        self.users[str(user.id)] = user
        return user


# login id -> number of OTHER schools it is a member of
_OTHER: dict[str, int] = {}
# (what, login id) for each sign-out a reset did
_SIGNED_OUT: list[tuple[str, str]] = []


@pytest.fixture
def env(monkeypatch):
    import app.main as main
    from app.api import deps
    from app.api.routes import internal

    a_only = FakeUser(email="teacher@a.example.com", managed_by_school_id=SCHOOL_A)
    shared = FakeUser(email="parent@both.example.com", managed_by_school_id=SCHOOL_A)
    b_only = FakeUser(email="principal@b.example.com", managed_by_school_id=SCHOOL_B)
    platform_made = FakeUser(email="ops@example.com", managed_by_school_id=None)
    admin = FakeUser(email="root@example.com", is_superadmin=True)
    _Repo.users = {str(u.id): u for u in (a_only, shared, b_only, platform_made, admin)}
    _Repo.passwords = {}
    _OTHER.clear()
    _OTHER[str(shared.id)] = 1  # also a member at school B

    async def _other(_factory, user_id, _school_id):
        return _OTHER.get(str(user_id), 0)

    monkeypatch.setattr(internal, "UserRepository", _Repo)
    monkeypatch.setattr(internal, "get_session_factory", lambda: None)
    monkeypatch.setattr(login_owner, "other_school_count", _other)

    class _Tokens:
        def __init__(self, _session) -> None:
            pass

        async def revoke_all_for_user(self, user_id) -> None:
            _SIGNED_OUT.append(("refresh tokens revoked", str(user_id)))

    async def _end_sessions(_redis, user_id) -> None:
        _SIGNED_OUT.append(("access tokens ended", str(user_id)))

    _SIGNED_OUT.clear()
    monkeypatch.setattr(internal, "RefreshTokenRepository", _Tokens)
    monkeypatch.setattr(internal, "end_sessions", _end_sessions)
    monkeypatch.setattr(internal, "get_redis", lambda: None)

    async def _no_session():
        yield None

    main.app.dependency_overrides[deps.get_session] = _no_session
    token = internal.get_settings().internal_service_token
    with TestClient(main.app) as c:
        c.headers.update({"X-Internal-Token": token})
        yield c, {"a_only": a_only, "shared": shared, "b_only": b_only,
                  "platform_made": platform_made, "admin": admin}
    main.app.dependency_overrides.clear()


def _reset(c, *, user=None, email=None, school=None, platform=False):
    body = {"password": "Attacker-Chosen-1", "platform": platform}
    if user is not None:
        body["user_id"] = str(user.id)
    if email is not None:
        body["email"] = email
    if school is not None:
        body["school_id"] = str(school)
    return c.post("/internal/users/set-password", json=body)


# --- set-password -----------------------------------------------------------

def test_a_school_resets_a_login_it_issued(env) -> None:
    c, u = env
    r = _reset(c, user=u["a_only"], school=SCHOOL_A)
    assert r.status_code == 200, r.text
    assert str(u["a_only"].id) in _Repo.passwords


def test_a_reset_signs_the_login_out_everywhere(env) -> None:
    # Whoever was signed in with the old password (or holds a token taken
    # from it) is out at once, not when their token expires.
    c, u = env
    assert _reset(c, user=u["a_only"], school=SCHOOL_A).status_code == 200
    who = str(u["a_only"].id)
    assert _SIGNED_OUT == [("refresh tokens revoked", who), ("access tokens ended", who)]


def test_a_refused_reset_signs_nobody_out(env) -> None:
    c, u = env
    assert _reset(c, user=u["b_only"], school=SCHOOL_A).status_code == 403
    assert _SIGNED_OUT == []


def test_a_school_cannot_reset_another_schools_login(env) -> None:
    """The original takeover: school A typing school B's principal's email."""
    c, u = env
    r = _reset(c, email="principal@b.example.com", school=SCHOOL_A)
    assert r.status_code == 403
    assert "did not create" in r.json()["error"]["message"]
    assert str(u["b_only"].id) not in _Repo.passwords


def test_a_login_shared_with_another_school_is_not_reset_by_either(env) -> None:
    c, u = env
    r = _reset(c, user=u["shared"], school=SCHOOL_A)
    assert r.status_code == 403
    assert "another school" in r.json()["error"]["message"]
    assert str(u["shared"].id) not in _Repo.passwords


def test_a_platform_issued_login_is_not_a_schools_to_reset(env) -> None:
    c, u = env
    assert _reset(c, user=u["platform_made"], school=SCHOOL_A).status_code == 403


@pytest.mark.parametrize("platform", [False, True])
def test_a_platform_admin_is_never_reset_through_internal(env, platform) -> None:
    c, u = env
    r = _reset(c, user=u["admin"], school=None if platform else SCHOOL_A, platform=platform)
    assert r.status_code == 403
    assert str(u["admin"].id) not in _Repo.passwords


def test_a_request_naming_no_school_and_not_the_platform_is_refused(env) -> None:
    c, u = env
    assert _reset(c, user=u["a_only"]).status_code == 403


def test_the_platform_may_reset_a_school_login(env) -> None:
    c, u = env
    assert _reset(c, user=u["shared"], platform=True).status_code == 200


def test_an_id_whose_email_moved_on_is_a_conflict_not_a_reset(env) -> None:
    c, u = env
    r = _reset(c, user=u["a_only"], email="someone.else@a.example.com", school=SCHOOL_A)
    assert r.status_code == 409
    assert str(u["a_only"].id) not in _Repo.passwords


def test_a_bad_school_id_is_a_validation_error(env) -> None:
    c, u = env
    r = c.post("/internal/users/set-password", json={
        "user_id": str(u["a_only"].id), "password": "x" * 12, "school_id": "not-a-uuid",
    })
    assert r.status_code == 422


# --- change-email -------------------------------------------------------------

def test_a_school_cannot_rename_another_schools_login(env) -> None:
    c, u = env
    r = c.post("/internal/users/change-email", json={
        "user_id": str(u["b_only"].id), "current_email": "principal@b.example.com",
        "new_email": "attacker@a.example.com", "school_id": str(SCHOOL_A),
    })
    assert r.status_code == 403
    assert u["b_only"].email == "principal@b.example.com"


def test_a_shared_login_is_not_renamed_by_one_school(env) -> None:
    c, u = env
    r = c.post("/internal/users/change-email", json={
        "user_id": str(u["shared"].id), "current_email": "parent@both.example.com",
        "new_email": "x@a.example.com", "school_id": str(SCHOOL_A),
    })
    assert r.status_code == 403
    assert u["shared"].email == "parent@both.example.com"


# --- create -------------------------------------------------------------------

def test_creating_a_login_records_the_issuing_school(env) -> None:
    c, _u = env
    r = c.post("/internal/users", json={
        "email": "new.teacher@a.example.com", "password": "x" * 12, "school_id": str(SCHOOL_A),
    })
    assert r.status_code == 200, r.text
    made = _Repo.users[r.json()["id"]]
    assert made.managed_by_school_id == SCHOOL_A


def test_asking_for_an_existing_email_does_not_hand_it_over(env) -> None:
    """create_user returns an existing login unchanged: no password, no owner change."""
    c, u = env
    r = c.post("/internal/users", json={
        "email": "principal@b.example.com", "password": "Attacker-Chosen-1",
        "school_id": str(SCHOOL_A),
    })
    assert r.status_code == 200
    assert r.json()["existed"] is True
    assert u["b_only"].managed_by_school_id == SCHOOL_B
    assert str(u["b_only"].id) not in _Repo.passwords
