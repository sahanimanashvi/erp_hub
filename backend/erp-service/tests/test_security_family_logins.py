"""Security regression: Student / Parent Logins can't take over a staff login.

Student Logins took any email. With the principal's address typed in,
create_login came back "existed" with the principal's login, the pupil was
linked to it (plus a student membership), and Generate new password then reset
it by id. auth only checked that this school issued the login, which it had.
Any office employee with an ERP_MANAGE module could sign in as the principal.
Parent Logins had the same hole through the guardian's email.

Now every create and reset says ``family_only`` (auth refuses a login holding
any role but student and parent, anywhere), and the routes refuse to link an
existing login that holds another role in this school.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from types import SimpleNamespace as NS

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app import school_logins  # noqa: E402
from app.api.routes import parent_logins, student_logins  # noqa: E402
from skolar_common.exceptions import ConflictError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())
PRINCIPAL_LOGIN = str(uuid.uuid4())
OFFICE = Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.STAFF)


class _Recorder:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict]] = []

    async def __call__(self, path, payload):
        self.calls.append((path, payload))
        return {"id": PRINCIPAL_LOGIN, "existed": True}


def test_creates_and_resets_say_the_login_is_a_familys(monkeypatch) -> None:
    auth = _Recorder()
    monkeypatch.setattr(school_logins, "auth_post", auth)
    asyncio.run(school_logins.create_login(
        email="principal@school.in", password="x" * 12, full_name="P", school_id=SCHOOL,
        made_up=False,
    ))
    asyncio.run(school_logins.reset_password(
        user_id=PRINCIPAL_LOGIN, email=None, password="x" * 12, school_id=SCHOOL,
    ))
    assert [p["family_only"] for _path, p in auth.calls] == [True, True]


class _Db:
    """The rows the login routes read: the pupil (and guardian), nobody else
    using the address, and the roles the existing login holds here."""

    def __init__(self, student, *, guardian=None, staff_role: str | None = "principal") -> None:
        self.student, self.guardian, self.staff_role = student, guardian, staff_role
        self.sql: list[str] = []
        self.committed = False

    async def execute(self, stmt, params=None):
        sql = " ".join(str(stmt).split())
        self.sql.append(sql)
        if sql.startswith("SELECT role FROM memberships"):
            row = (self.staff_role,) if self.staff_role else None
            return NS(first=lambda: row)
        if "FROM guardians" in sql and self.guardian is not None and "student_guardians" in sql:
            return NS(all=lambda: [(self.guardian, True)])
        if sql.startswith("SELECT students.") or sql.startswith("SELECT students "):
            return NS(scalar_one_or_none=lambda: self.student)
        return NS(first=lambda: None, scalar_one_or_none=lambda: None, all=lambda: [])

    async def commit(self) -> None:
        self.committed = True


def _pupil():
    return NS(id=uuid.uuid4(), user_id=None, first_name="Ria", last_name="Shah",
              admission_no="1001", status="active", profile={})


def _existing_login(monkeypatch, module) -> None:
    async def _create(**_kw):
        return {"id": PRINCIPAL_LOGIN, "email": _kw["email"], "existed": True}

    monkeypatch.setattr(module, "create_login", _create)


def test_a_student_login_is_not_linked_to_the_principals_login(monkeypatch) -> None:
    _existing_login(monkeypatch, student_logins)
    pupil = _pupil()
    db = _Db(pupil)
    body = student_logins.StudentLoginCreate(student_id=str(pupil.id), email="principal@school.in")
    with pytest.raises(ConflictError, match="as staff"):
        asyncio.run(student_logins.create_student_login(body, OFFICE, db))
    assert pupil.user_id is None
    assert not any(s.startswith("INSERT INTO memberships") for s in db.sql)
    assert not db.committed


def test_a_parent_login_is_not_linked_to_the_principals_login(monkeypatch) -> None:
    _existing_login(monkeypatch, parent_logins)
    pupil = _pupil()
    guardian = NS(id=uuid.uuid4(), user_id=None, email="principal@school.in",
                  first_name="A", last_name="Parent")
    db = _Db(pupil, guardian=guardian)
    body = parent_logins.ParentLoginCreate(student_id=str(pupil.id))
    with pytest.raises(ConflictError, match="as staff"):
        asyncio.run(parent_logins.create_parent_login(body, OFFICE, db))
    assert guardian.user_id is None
    assert not any(s.startswith("INSERT INTO memberships") for s in db.sql)
    assert not db.committed


def test_an_existing_family_login_is_still_linked(monkeypatch) -> None:
    """A parent whose login already exists (a child at another school) is linked as before."""
    _existing_login(monkeypatch, student_logins)
    pupil = _pupil()
    db = _Db(pupil, staff_role=None)
    body = student_logins.StudentLoginCreate(student_id=str(pupil.id), email="family@home.in")
    out = asyncio.run(student_logins.create_student_login(body, OFFICE, db))
    assert out.existed is True and out.password is None
    assert str(pupil.user_id) == PRINCIPAL_LOGIN
    assert any(s.startswith("INSERT INTO memberships") for s in db.sql)


def test_the_link_check_reads_this_schools_non_family_roles() -> None:
    seen: dict = {}

    class _One:
        async def execute(self, stmt, params):
            seen["sql"], seen["params"] = " ".join(str(stmt).split()), params
            return NS(first=lambda: None)

    asyncio.run(school_logins.assert_family_login(_One(), PRINCIPAL_LOGIN, SCHOOL))
    assert "FROM memberships" in seen["sql"] and "school_id = :s" in seen["sql"]
    assert seen["params"]["fam"] == ["student", "parent"]
    assert str(seen["params"]["s"]) == SCHOOL
