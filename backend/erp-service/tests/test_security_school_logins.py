"""Security regression: a school's records can't reach another school's logins.

Found in review (tenant isolation, shared logins):

1. Made-up sign-in addresses for pupils/parents with no email were built from
   the admission number alone, so two schools' pupil 1001 got the SAME address
   and the second school was handed the first school's login.
2. Staff, student and guardian bodies accepted any ``user_id``: a school could
   tie any login on the platform to its records.
3. Deleting a person deleted their login and every membership it had, in every
   school, so a school could erase another school's teacher, or any account.
4. Password resets went by email with no say from auth on who owns the login.
"""

from __future__ import annotations

import asyncio
import inspect
import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app import school_logins  # noqa: E402
from app.api.routes import parent_logins, people, student_logins  # noqa: E402
from skolar_common.exceptions import ConflictError, ForbiddenError, ValidationError  # noqa: E402

SCHOOL_A = "6f1c2d3e-aaaa-4000-8000-000000000001"
SCHOOL_B = "9b8a7c6d-bbbb-4000-8000-000000000002"


# --- 1. made-up addresses ---------------------------------------------------------

def test_the_same_admission_number_at_two_schools_gives_two_addresses() -> None:
    a = school_logins.made_up_address("student", "1001", SCHOOL_A)
    b = school_logins.made_up_address("student", "1001", SCHOOL_B)
    assert a != b
    assert a.endswith("@students.skolarbot.com")
    parent = school_logins.made_up_address("parent", "1001", SCHOOL_A)
    assert parent.endswith("@parents.skolarbot.com")


def test_an_odd_admission_number_still_makes_a_valid_local_part() -> None:
    address = school_logins.made_up_address("student", " ADM/2024 #7 ", SCHOOL_A)
    local = address.split("@")[0]
    assert all(ch.isalnum() or ch in ".-" for ch in local), address
    assert ".." not in local


class _Auth:
    """Stands in for auth-service /internal: existing addresses, calls made."""

    def __init__(self, taken: set[str]) -> None:
        self.taken = taken
        self.calls: list[tuple[str, dict]] = []

    async def __call__(self, path, payload):
        self.calls.append((path, payload))
        if path == "/users":
            existed = payload["email"] in self.taken
            return {"id": str(uuid.uuid4()), "existed": existed}
        return {}


def test_a_made_up_address_already_taken_is_never_reused(monkeypatch) -> None:
    address = school_logins.made_up_address("student", "1001", SCHOOL_A)
    auth = _Auth(taken={address})
    monkeypatch.setattr(school_logins, "auth_post", auth)
    out = asyncio.run(school_logins.create_login(
        email=address, password="x" * 12, full_name="Pupil", school_id=SCHOOL_A, made_up=True,
    ))
    assert out["existed"] is False
    assert out["email"] != address
    # Every attempt named the issuing school.
    assert all(p["school_id"] == SCHOOL_A for _path, p in auth.calls)


def test_a_made_up_address_that_stays_taken_fails_rather_than_links(monkeypatch) -> None:
    class _AlwaysTaken(_Auth):
        async def __call__(self, path, payload):
            self.calls.append((path, payload))
            return {"id": str(uuid.uuid4()), "existed": True}

    monkeypatch.setattr(school_logins, "auth_post", _AlwaysTaken(set()))
    with pytest.raises(ConflictError):
        asyncio.run(school_logins.create_login(
            email="student.1001.6f1c2d3e@students.skolarbot.com", password="x" * 12,
            full_name="Pupil", school_id=SCHOOL_A, made_up=True,
        ))


def test_a_real_email_already_in_use_is_returned_as_existing(monkeypatch) -> None:
    """A parent with children at two schools keeps one login; nothing is reset."""
    auth = _Auth(taken={"parent@example.com"})
    monkeypatch.setattr(school_logins, "auth_post", auth)
    out = asyncio.run(school_logins.create_login(
        email="parent@example.com", password="x" * 12, full_name="P", school_id=SCHOOL_A,
        made_up=False,
    ))
    assert out["existed"] is True
    assert [path for path, _ in auth.calls] == ["/users"]


def test_the_routes_use_the_school_scoped_helpers() -> None:
    for module in (parent_logins, student_logins):
        src = inspect.getsource(module)
        assert "made_up_address(" in src and "create_login(" in src
        assert "reset_password(" in src
        # No private copy of the old unscoped helpers is left behind.
        assert "def _auth_post" not in src


# --- 4. resets go to auth naming the school ---------------------------------------

def test_a_reset_names_the_login_by_id_and_the_school_asking(monkeypatch) -> None:
    auth = _Auth(set())
    monkeypatch.setattr(school_logins, "auth_post", auth)
    uid = str(uuid.uuid4())
    asyncio.run(school_logins.reset_password(user_id=uid, email=None, password="x" * 12,
                                             school_id=SCHOOL_A))
    ((path, payload),) = auth.calls
    assert path == "/users/set-password"
    assert payload["user_id"] == uid and payload["school_id"] == SCHOOL_A
    assert "platform" not in payload


@pytest.mark.parametrize("status,exc", [(403, ForbiddenError), (409, ConflictError)])
def test_auths_refusal_is_passed_on_with_its_reason(monkeypatch, status, exc) -> None:
    import httpx

    class _Client:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, *_a, **_k):
            return httpx.Response(status, json={"error": {"message": "used at another school"}})

    monkeypatch.setattr(school_logins.httpx, "AsyncClient", _Client)
    with pytest.raises(exc, match="another school"):
        asyncio.run(school_logins.auth_post("/users/set-password", {}))


@pytest.mark.parametrize("fn", [
    parent_logins.reset_parent_password, student_logins.reset_student_password,
])
def test_the_reset_routes_reset_by_login_id_for_the_active_school(fn) -> None:
    src = inspect.getsource(fn)
    assert "reset_password(" in src
    assert "active_school_id(principal)" in src


# --- 2. a user_id from the request must be this school's member ---------------------

class _MemberDb:
    """The membership lookup, then (for a member) which other record holds the login."""

    def __init__(self, member: bool, linked: tuple | None = None) -> None:
        self.member, self.linked = member, linked
        self.params: dict | None = None

    async def execute(self, stmt, params):
        if "FROM memberships" in str(stmt):
            self.params = params
            return SimpleNamespace(first=lambda: (1,) if self.member else None)
        assert "FROM staff" in str(stmt) and "FROM students" in str(stmt) and "FROM guardians" in str(stmt)
        return SimpleNamespace(first=lambda: self.linked)


def test_no_user_id_is_fine() -> None:
    assert asyncio.run(school_logins.member_login(_MemberDb(False), None, SCHOOL_A)) is None
    assert asyncio.run(school_logins.member_login(_MemberDb(False), "", SCHOOL_A)) is None


def test_a_login_from_another_school_is_refused() -> None:
    db = _MemberDb(member=False)
    with pytest.raises(ForbiddenError, match="not a member"):
        asyncio.run(school_logins.member_login(db, str(uuid.uuid4()), SCHOOL_A))
    assert str(db.params["s"]) == SCHOOL_A


def test_this_schools_member_is_accepted() -> None:
    uid = uuid.uuid4()
    assert asyncio.run(school_logins.member_login(_MemberDb(True), str(uid), SCHOOL_A)) == uid


def test_a_malformed_user_id_is_a_validation_error() -> None:
    with pytest.raises(ValidationError):
        asyncio.run(school_logins.member_login(_MemberDb(True), "'; drop table users", SCHOOL_A))


@pytest.mark.parametrize("route", [
    people.create_staff, people.create_student, people.add_guardian, people.update_guardian,
])
def test_every_route_that_takes_a_user_id_checks_it(route) -> None:
    assert "member_login(" in inspect.getsource(route)


# --- 3. deleting a person only touches this school ------------------------------------

class _SqlLog:
    def __init__(self) -> None:
        self.sql: list[tuple[str, dict]] = []

    async def execute(self, stmt, params=None):
        self.sql.append((" ".join(str(stmt).split()), params or {}))
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: []))


def test_the_purge_removes_only_this_schools_membership_and_never_a_shared_login() -> None:
    db = _SqlLog()
    uid = str(uuid.uuid4())
    asyncio.run(people._purge_logins(db, school_id=SCHOOL_A, user_id=uid, roles=("teacher",)))
    deletes = [(sql, p) for sql, p in db.sql if sql.startswith("DELETE")]
    assert deletes, "the purge must still remove this school's access"
    for sql, p in deletes:
        assert p["uid"] == uid and p["sch"] == SCHOOL_A
        if "FROM memberships" in sql.split("WHERE")[0]:
            assert "school_id = CAST(:sch AS uuid)" in sql
        else:
            # refresh tokens and the login itself: only an orphan this school issued
            assert "managed_by_school_id = CAST(:sch AS uuid)" in sql
            assert "NOT u.is_superadmin" in sql
            assert "NOT EXISTS (SELECT 1 FROM memberships" in sql


@pytest.mark.parametrize("fn", [people._purge_student, people._purge_staff])
def test_every_purge_runs_with_the_school_named(fn) -> None:
    assert "school_id" in inspect.signature(fn).parameters
    assert "_purge_logins(db, school_id=school_id" in inspect.getsource(fn)
