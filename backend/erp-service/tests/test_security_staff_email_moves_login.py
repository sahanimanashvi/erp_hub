"""Security regression: HR can't take over the principal's login by editing an email.

PATCH /staff/{id} with a new email moves the record's login to it (BUG-045).
The principal's staff record (self_link provisions it) is linked to the
principal's login, and auth only checked that this school issued the login.
So HR (STAFF_WRITE) set the principal's staff email to an address HR held, the
principal's login moved there, and "Forgot password" did the rest. An unlinked
record carrying a colleague's email moved THEIR login the same way.

Now only a linked record moves a login, and one that holds any role here
besides an employee's (the principal's) is moved only when the principal asks;
auth is told the same (``allowed_roles``) and checks it in every school.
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
from app import staff_login_email as sle  # noqa: E402
from app.api.routes import people  # noqa: E402
from app.models import Staff  # noqa: E402
from app.schemas import StaffUpdate  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())
LOGIN = uuid.uuid4()
OLD = "principal@school.in"


def _who(role: Role) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role)


class _Db:
    """The staff row, its login's address, and the roles that login holds here."""

    def __init__(self, row, roles) -> None:
        self.row, self.roles = row, roles

    async def get(self, _model, _id):
        return self.row

    async def execute(self, stmt, params=None):
        if "FROM memberships" in str(stmt):
            return NS(scalars=lambda: NS(all=lambda: list(self.roles)))
        return NS(first=lambda: (OLD,))

    async def scalar(self, stmt, params=None):
        return None  # the new address is free

    async def flush(self) -> None:
        pass

    async def refresh(self, _row) -> None:
        pass


def _principals_record() -> Staff:
    return Staff(
        id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), user_id=LOGIN, employee_no="EMP-PRINCIPAL",
        first_name="Head", last_name=None, email=OLD, phone=None, designation="Principal",
        status="active", profile={},
    )


@pytest.fixture
def moved(monkeypatch):
    sent: list = []

    async def _move(move):
        sent.append(move)

    monkeypatch.setattr(people, "move_login_email", _move)
    return sent


def test_hr_cannot_move_the_principals_login(moved) -> None:
    row = _principals_record()
    db = _Db(row, ["principal"])
    with pytest.raises(ForbiddenError, match="only the principal"):
        asyncio.run(people.update_staff(str(row.id), StaffUpdate(email="hr.owns@this.in"), _who(Role.HR), db))
    assert moved == [] and row.email == OLD


def test_the_principal_may_move_their_own_login(moved) -> None:
    row = _principals_record()
    db = _Db(row, ["principal", "teacher"])
    asyncio.run(people.update_staff(str(row.id), StaffUpdate(email="head@school.in"), _who(Role.PRINCIPAL), db))
    [move] = moved
    assert move.user_id == str(LOGIN) and move.new == "head@school.in"
    assert move.allowed_roles is None


def test_hr_still_moves_a_teachers_login_and_says_so_to_auth(moved) -> None:
    row = _principals_record()
    row.designation, row.employee_no = "Teacher", "EMP-7"
    db = _Db(row, ["teacher"])
    asyncio.run(people.update_staff(str(row.id), StaffUpdate(email="t.new@school.in"), _who(Role.HR), db))
    [move] = moved
    assert set(move.allowed_roles) == {"teacher", "staff", "hr", "accountant"}


def test_a_login_that_is_also_a_parent_here_is_the_principals_to_move() -> None:
    row = NS(user_id=LOGIN, email=OLD, profile={})
    with pytest.raises(ForbiddenError, match="parent"):
        asyncio.run(sle.plan_login_email_change(_Db(row, ["teacher", "parent"]), row, "x@school.in", SCHOOL))


def test_an_unlinked_record_carrying_someones_email_moves_nothing() -> None:
    row = NS(user_id=None, email=OLD, profile={"loginEmail": OLD})
    assert asyncio.run(sle.plan_login_email_change(_Db(row, ["principal"]), row, "x@school.in", SCHOOL)) is None
