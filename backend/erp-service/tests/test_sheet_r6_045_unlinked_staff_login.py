"""Principal TEST 2 BUG-045 (round 6): an email changed on Employee Search moves
the login even when the staff record was never linked to it.

Round 5 moved the login only through ``staff.user_id``, which only Add Employee
sets. A login made any other way (Login Details > Generate new password creates
one, Members, an import) left the record unlinked, so changing its email still
left the employee signing in with the old address. Now such a login is found by
the record's own address among this school's members, as deleting an employee
already finds it; two matches are ambiguous and nothing moves.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ConflictError  # noqa: E402

from app import staff_login_email as sle  # noqa: E402

UID = str(uuid.uuid4())
SCHOOL = str(uuid.uuid4())
OLD = "old.teacher@school.in"


class _Db:
    """users / memberships as the queries see them: ``by_address`` is the
    logins of this school's members at the record's addresses."""

    def __init__(self, by_address: list[str], login_email: str | None = OLD, taken: bool = False) -> None:
        self.by_address, self.login_email, self.taken = by_address, login_email, taken
        self.address_params: dict | None = None

    async def execute(self, stmt, params):
        sql = str(stmt)
        if "JOIN memberships" in sql:
            self.address_params = params
            return NS(all=lambda: [(u,) for u in self.by_address])
        row = (self.login_email,) if self.login_email is not None else None
        return NS(first=lambda: row)

    async def scalar(self, stmt, params):
        sql = str(stmt)
        if "FROM memberships" in sql:
            return 1
        if "FROM users" in sql:
            return 1 if self.taken else None
        raise AssertionError(sql)


def _unlinked(**kw):
    base = dict(user_id=None, email=OLD, profile={"loginEmail": OLD})
    base.update(kw)
    return NS(**base)


def _plan(row, new, db):
    return asyncio.run(sle.plan_login_email_change(db, row, new, SCHOOL))


def test_sheet_r6_045_an_unlinked_record_moves_the_login_at_its_address() -> None:
    db = _Db([UID])
    move = _plan(_unlinked(), "New.Teacher@School.in", db)
    assert move == sle.LoginMove(user_id=UID, current=OLD, new="new.teacher@school.in", school_id=SCHOOL)
    # Looked up by the record's own addresses, in this school only.
    assert db.address_params == {"e": [OLD], "s": SCHOOL}


def test_sheet_r6_045_the_record_then_shows_the_new_login() -> None:
    row = _unlinked()
    sle.apply_login_move(row, _plan(row, "new.teacher@school.in", _Db([UID])))
    assert row.email == "new.teacher@school.in"
    assert row.profile["loginEmail"] == "new.teacher@school.in"


@pytest.mark.parametrize("found", [[], [UID, str(uuid.uuid4())]])
def test_sheet_r6_045_no_login_or_two_logins_at_the_address_moves_nothing(found) -> None:
    assert _plan(_unlinked(), "new.teacher@school.in", _Db(found)) is None


def test_sheet_r6_045_a_record_with_no_address_looks_nothing_up() -> None:
    db = _Db([UID])
    assert _plan(_unlinked(email=None, profile={}), "new.teacher@school.in", db) is None
    assert db.address_params is None


def test_sheet_r6_045_an_address_another_login_holds_is_still_refused() -> None:
    with pytest.raises(ConflictError, match="another login"):
        _plan(_unlinked(), "taken@school.in", _Db([UID], taken=True))
