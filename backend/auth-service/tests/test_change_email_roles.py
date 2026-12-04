"""Security regression: an employee's email edit can't move the principal's login.

erp moves a staff record's login to the record's new email through
/internal/users/change-email. login_owner only asked whether this school
issued the login and no other school uses it, so HR editing the principal's
staff record moved the principal's login to an address HR held, and "Forgot
password" handed it over. erp now names the roles the login may hold
(``allowed_roles``: an employee's, unless the principal asks), and auth refuses
a login holding any other role, in any school, or a platform admin's.
"""

from __future__ import annotations

import uuid

import pytest
from app import login_owner
from fastapi.testclient import TestClient

from tests.conftest import FakeUser
from tests.test_login_owner import _Repo

SCHOOL_A = uuid.uuid4()
STAFF = ["accountant", "hr", "staff", "teacher"]
_ROLES: dict[str, set[str]] = {}


@pytest.fixture
def env(monkeypatch):
    import app.main as main
    from app.api import deps
    from app.api.routes import internal

    principal = FakeUser(email="principal@a.example.com", managed_by_school_id=SCHOOL_A)
    teacher = FakeUser(email="teacher@a.example.com", managed_by_school_id=SCHOOL_A)
    _Repo.users = {str(u.id): u for u in (principal, teacher)}
    _ROLES.clear()
    _ROLES[str(principal.id)] = {"principal", "teacher"}
    _ROLES[str(teacher.id)] = {"teacher"}

    async def _no_other_school(_factory, _user_id, _school_id):
        return 0

    async def _outside(_factory, user_id, allowed):
        return len(_ROLES.get(str(user_id), set()) - set(allowed))

    monkeypatch.setattr(internal, "UserRepository", _Repo)
    monkeypatch.setattr(internal, "get_session_factory", lambda: None)
    monkeypatch.setattr(login_owner, "other_school_count", _no_other_school)
    monkeypatch.setattr(login_owner, "roles_outside", _outside)

    async def _no_session():
        yield None

    main.app.dependency_overrides[deps.get_session] = _no_session
    token = internal.get_settings().internal_service_token
    with TestClient(main.app) as c:
        c.headers.update({"X-Internal-Token": token})
        yield c, {"principal": principal, "teacher": teacher}
    main.app.dependency_overrides.clear()


def _move(c, user, new, *, allowed_roles=STAFF):
    body = {"user_id": str(user.id), "current_email": user.email, "new_email": new,
            "school_id": str(SCHOOL_A)}
    if allowed_roles is not None:
        body["allowed_roles"] = allowed_roles
    return c.post("/internal/users/change-email", json=body)


def test_an_employees_email_edit_cannot_move_the_principals_login(env) -> None:
    c, u = env
    r = _move(c, u["principal"], "hr.owns.this@a.example.com")
    assert r.status_code == 403
    assert "another role" in r.json()["error"]["message"]
    assert u["principal"].email == "principal@a.example.com"


def test_a_teachers_login_still_moves(env) -> None:
    c, u = env
    r = _move(c, u["teacher"], "t.new@a.example.com")
    assert r.status_code == 200, r.text
    assert u["teacher"].email == "t.new@a.example.com"


def test_the_principal_asking_names_no_roles_and_may_move_it(env) -> None:
    c, u = env
    assert _move(c, u["principal"], "head@a.example.com", allowed_roles=None).status_code == 200
