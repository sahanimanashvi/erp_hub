"""Security regression: a parent or pupil is never matched to a staff record.

resolve_my_staff links an unlinked staff record to whoever signs in with the
record's email. It did so for any caller, parents and students included, so a
family whose address was on an employee's record (typed there by the office,
or a shared address) got that record from /staff/me and its payslips from
/payroll/payslips/mine. The email match is now only for a caller signed in as
an employee.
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
from app.api import self_link  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())
EMAIL = "rao.family@home.in"


class _Db:
    """No record linked to the caller; one unlinked record with the caller's email."""

    def __init__(self, staff) -> None:
        self.staff, self.queries = staff, 0

    async def execute(self, stmt, params=None):
        self.queries += 1
        sql = str(stmt)
        if "FROM users" in sql:
            return NS(first=lambda: (EMAIL, "Rao Family"))
        if "lower(staff.email)" in sql:
            return NS(scalar_one_or_none=lambda: self.staff)
        return NS(scalar_one_or_none=lambda: None)  # by user_id: none linked

    async def flush(self) -> None:
        pass

    async def refresh(self, _row) -> None:
        pass


def _who(role: Role) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role)


@pytest.mark.parametrize("role", [Role.PARENT, Role.STUDENT, None])
def test_a_family_login_is_not_handed_a_staff_record(role) -> None:
    staff = NS(id=uuid.uuid4(), user_id=None, email=EMAIL)
    assert asyncio.run(self_link.resolve_my_staff(_Db(staff), _who(role), provision=True)) is None
    assert staff.user_id is None


@pytest.mark.parametrize("role", [Role.TEACHER, Role.STAFF, Role.HR, Role.ACCOUNTANT, Role.PRINCIPAL])
def test_an_employee_is_still_matched_by_email(role) -> None:
    staff = NS(id=uuid.uuid4(), user_id=None, email=EMAIL)
    who = _who(role)
    assert asyncio.run(self_link.resolve_my_staff(_Db(staff), who)) is staff
    assert str(staff.user_id) == who.user_id
