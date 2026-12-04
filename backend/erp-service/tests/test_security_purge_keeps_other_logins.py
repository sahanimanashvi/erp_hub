"""Security regression: deleting a record can't delete the principal's login.

``_purge_logins`` found logins by the record's ``user_id`` AND by every email on
the record (``email``, profile email / loginEmail / username), all of which the
office sets. It then removed every membership that login had in this school,
and the login itself once none were left. So HR could save a staff row with the
principal's email (or ``user_id``) and delete it, and the principal was locked
out for good; a pupil's profile email did the same through Delete student.

Now only the record's own linked login is touched, only the membership the
record explains is removed, a login holding the principal role is left alone,
and a login already linked to another record can't be linked to a new one.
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
from app.api.routes import people  # noqa: E402
from skolar_common.exceptions import ConflictError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())
PRINCIPAL_LOGIN = str(uuid.uuid4())
HR = Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.HR)


class _Db:
    """Logs every statement. ``roles`` is what the linked login holds here;
    ``by_email`` is who a users lookup by email would find."""

    def __init__(self, row=None, roles=(), by_email=()) -> None:
        self.row, self.roles, self.by_email = row, list(roles), list(by_email)
        self.sql: list[tuple[str, dict]] = []

    async def get(self, _model, _id):
        return self.row

    def expunge(self, _row) -> None:
        pass

    async def execute(self, stmt, params=None):
        sql = " ".join(str(stmt).split())
        self.sql.append((sql, dict(params or {})))
        if sql.startswith("SELECT role FROM memberships"):
            return NS(scalars=lambda: NS(all=lambda: list(self.roles)))
        if sql.startswith("SELECT id FROM users"):
            return NS(scalars=lambda: NS(all=lambda: list(self.by_email)))
        return NS(scalars=lambda: NS(all=lambda: []))

    def deletes(self, table: str) -> list[tuple[str, dict]]:
        return [(s, p) for s, p in self.sql if s.startswith(f"DELETE FROM {table}")]


def _staff(**kw):
    base = dict(id=uuid.uuid4(), user_id=None, school_id=uuid.UUID(SCHOOL),
                email="principal@school.in", profile={"loginEmail": "principal@school.in"})
    base.update(kw)
    return NS(**base)


def test_deleting_a_staff_row_carrying_the_principals_email_leaves_the_principal() -> None:
    db = _Db(row=_staff(), by_email=[PRINCIPAL_LOGIN])
    asyncio.run(people.delete_staff(str(db.row.id), HR, db))
    assert db.deletes("memberships") == [] and db.deletes("users") == []
    assert not any("FROM users WHERE lower(email)" in s for s, _p in db.sql)


def test_deleting_a_staff_row_linked_to_the_principals_login_leaves_it() -> None:
    db = _Db(row=_staff(user_id=uuid.UUID(PRINCIPAL_LOGIN)), roles=["principal", "teacher"])
    asyncio.run(people.delete_staff(str(db.row.id), HR, db))
    assert db.deletes("memberships") == [] and db.deletes("users") == []


def test_a_staff_record_removes_only_its_staff_role() -> None:
    """A teacher who is also a parent here keeps the parent login."""
    uid = str(uuid.uuid4())
    db = _Db(row=_staff(user_id=uuid.UUID(uid)), roles=["teacher", "parent"])
    asyncio.run(people.delete_staff(str(db.row.id), HR, db))
    [(sql, params)] = db.deletes("memberships")
    assert "role = ANY(CAST(:roles AS text[]))" in sql
    assert params["uid"] == uid and params["sch"] == SCHOOL
    assert "parent" not in params["roles"] and "principal" not in params["roles"]
    assert set(params["roles"]) == {"teacher", "staff", "hr", "accountant"}


def test_deleting_a_student_with_the_principals_email_on_the_profile(monkeypatch) -> None:
    async def _no_enrollment(*_a, **_k):
        return None

    monkeypatch.setattr(people, "sync_enrollment", _no_enrollment)
    pupil = NS(id=uuid.uuid4(), user_id=None, school_id=uuid.UUID(SCHOOL), status="active",
               profile={"email": "principal@school.in"})
    db = _Db(by_email=[PRINCIPAL_LOGIN])
    asyncio.run(people._deactivate_student(db, pupil, HR))
    assert db.deletes("memberships") == [] and db.deletes("users") == []


def test_a_pupils_login_loses_only_its_student_role(monkeypatch) -> None:
    async def _no_enrollment(*_a, **_k):
        return None

    monkeypatch.setattr(people, "sync_enrollment", _no_enrollment)
    uid = uuid.uuid4()
    pupil = NS(id=uuid.uuid4(), user_id=uid, school_id=uuid.UUID(SCHOOL), status="active", profile={})
    db = _Db(roles=["student", "parent"])
    asyncio.run(people._deactivate_student(db, pupil, HR))
    [(_sql, params)] = db.deletes("memberships")
    assert params["roles"] == ["student"]


# --- a login already linked to a record can't be linked to another --------------

class _LinkDb:
    def __init__(self, linked) -> None:
        self.linked = linked
        self.params: dict | None = None

    async def execute(self, stmt, params):
        if "FROM memberships" in str(stmt):
            return NS(first=lambda: (1,))
        self.params = params
        return NS(first=lambda: self.linked)


def test_a_login_linked_to_another_record_is_refused() -> None:
    db = _LinkDb(("an employee", "The", "Principal"))
    with pytest.raises(ConflictError, match="already belongs to an employee"):
        asyncio.run(school_logins.member_login(db, PRINCIPAL_LOGIN, SCHOOL))


def test_a_record_keeps_its_own_login_on_edit() -> None:
    gid = uuid.uuid4()
    db = _LinkDb(None)
    assert asyncio.run(school_logins.member_login(db, PRINCIPAL_LOGIN, SCHOOL, record_id=gid)) == uuid.UUID(PRINCIPAL_LOGIN)
    assert db.params["r"] == str(gid)
