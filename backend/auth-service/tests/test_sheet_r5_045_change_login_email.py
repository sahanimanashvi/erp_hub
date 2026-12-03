"""Principal TEST 2 BUG-045: correcting an employee's email moves their login with it.

auth-service had no way to change a login's address, so erp-service could only
edit the staff record and the employee kept signing in with the old one. The
internal route changes it, guarded by the internal token, a compare-and-set on
the current address, and a refusal for an address another login holds.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient

from tests.conftest import FakeUser

SCHOOL = uuid.uuid4()


class _Repo:
    users: dict[str, FakeUser] = {}

    def __init__(self, _session) -> None:
        pass

    async def get_by_id(self, user_id):
        return self.users.get(str(user_id))

    async def get_by_email(self, email):
        return next((u for u in self.users.values() if u.email == email.lower()), None)

    async def set_email(self, user, email):
        user.email = email.strip().lower()


@pytest.fixture
def client(monkeypatch):
    import app.main as main
    from app.api import deps
    from app.api.routes import internal

    # Issued by SCHOOL and used nowhere else: SCHOOL may move it
    # (app/login_owner.py; test_login_owner.py covers the refusals).
    teacher = FakeUser(email="old.teacher@school.in", managed_by_school_id=SCHOOL)
    other = FakeUser(email="taken@school.in")
    admin = FakeUser(email="root@skolar.ai", is_superadmin=True)
    _Repo.users = {str(u.id): u for u in (teacher, other, admin)}
    monkeypatch.setattr(internal, "UserRepository", _Repo)
    monkeypatch.setattr(internal, "get_session_factory", lambda: None)

    async def _no_other_school(_factory, _user_id, _school_id):
        return 0

    monkeypatch.setattr("app.login_owner.other_school_count", _no_other_school)

    async def _no_session():
        yield None

    main.app.dependency_overrides[deps.get_session] = _no_session
    token = internal.get_settings().internal_service_token
    with TestClient(main.app) as c:
        c.headers.update({"X-Internal-Token": token})
        yield c, teacher, admin
    main.app.dependency_overrides.clear()


def _change(c, user_id, current, new):
    return c.post("/internal/users/change-email", json={
        "user_id": str(user_id), "current_email": current, "new_email": new, "school_id": str(SCHOOL),
    })


def test_sheet_r5_045_the_login_takes_the_new_address_lowercased(client) -> None:
    c, teacher, _ = client
    r = _change(c, teacher.id, "old.teacher@school.in", "New.Teacher@School.in")
    assert r.status_code == 200, r.text
    assert r.json()["changed"] is True
    assert teacher.email == "new.teacher@school.in"


def test_sheet_r5_045_an_address_another_login_holds_is_refused(client) -> None:
    c, teacher, _ = client
    r = _change(c, teacher.id, "old.teacher@school.in", "taken@school.in")
    assert r.status_code == 409
    assert "another login" in r.text
    assert teacher.email == "old.teacher@school.in"


def test_a_stale_current_address_is_refused(client) -> None:
    c, teacher, _ = client
    r = _change(c, teacher.id, "someone.else@school.in", "new@school.in")
    assert r.status_code == 409
    assert teacher.email == "old.teacher@school.in"


def test_a_super_admin_login_is_not_changed(client) -> None:
    c, _, admin = client
    r = _change(c, admin.id, "root@skolar.ai", "x@school.in")
    assert r.status_code == 403
    assert admin.email == "root@skolar.ai"


def test_the_internal_token_is_required(client) -> None:
    c, teacher, _ = client
    r = c.post("/internal/users/change-email", headers={"X-Internal-Token": "wrong"},
               json={"user_id": str(teacher.id), "current_email": "old.teacher@school.in", "new_email": "n@school.in"})
    assert r.status_code == 401
    assert teacher.email == "old.teacher@school.in"


def test_an_unknown_login_is_404(client) -> None:
    c, _, _ = client
    assert _change(c, uuid.uuid4(), "a@school.in", "b@school.in").status_code == 404
