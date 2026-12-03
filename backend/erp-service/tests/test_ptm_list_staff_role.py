"""Staff portal > Meetings / PTM answered "Could not load meetings." for a login
whose school role is ``staff`` (office, librarian): GET /api/erp/ptm/meetings
asked for LMS_MANAGE, which only teachers and the principal hold, so the page
the principal had granted them returned 403.

Reading your own meetings is now open to every school employee; writing still
needs LMS_MANAGE. And because more people can read the list, a caller with no
staff row no longer gets the whole school unless they are the principal.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402

from app.api.routes import ptm  # noqa: E402

SCHOOL = str(uuid.uuid4())


def _who(role: Role) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role)


@pytest.mark.parametrize(
    "role", [Role.STAFF, Role.TEACHER, Role.PRINCIPAL, Role.HR, Role.ACCOUNTANT],
)
def test_every_employee_may_read_the_list(role):
    p = _who(role)
    assert asyncio.run(ptm._read(principal=p)) is p


@pytest.mark.parametrize("role", [Role.PARENT, Role.STUDENT, Role.TUTOR])
def test_families_read_theirs_elsewhere(role):
    with pytest.raises(ForbiddenError):
        asyncio.run(ptm._read(principal=_who(role)))


def test_staff_still_may_not_schedule():
    with pytest.raises(ForbiddenError):
        asyncio.run(ptm._edit(principal=_who(Role.STAFF)))


class _Rows:
    def __init__(self, first=None):
        self._first = first

    def first(self):
        return self._first

    def scalars(self):
        return iter(())


class _DB:
    """Answers the staff-row lookup, then records the list query."""

    def __init__(self, staff_row):
        self.staff_row = staff_row
        self.calls = 0
        self.listed = None

    async def execute(self, stmt, *_a, **_k):
        self.calls += 1
        if self.calls == 1:
            return _Rows(self.staff_row)
        self.listed = stmt
        return _Rows()


def _where(stmt) -> str:
    """The WHERE clause alone ("" when there is none): the column list names
    teacher_id and created_by too."""
    sql = str(stmt.compile(dialect=postgresql.dialect())).split("ORDER BY")[0]
    return sql.split("WHERE", 1)[1] if "WHERE" in sql else ""


def _list(role: Role, staff_row=None) -> str:
    db = _DB(staff_row)
    assert asyncio.run(ptm.list_meetings(principal=_who(role), db=db)) == []
    return _where(db.listed)


def test_staff_login_without_a_staff_row_sees_only_what_it_created():
    where = _list(Role.STAFF)
    assert "created_by" in where and "teacher_id" not in where


def test_teacher_login_without_a_staff_row_is_not_given_the_school():
    assert "created_by" in _list(Role.TEACHER)


def test_principal_without_a_staff_row_still_sees_the_school():
    assert _list(Role.PRINCIPAL) == ""


def test_linked_employee_sees_their_own():
    where = _list(Role.STAFF, staff_row=type("S", (), {"id": uuid.uuid4()})())
    assert "teacher_id" in where and "created_by" in where
