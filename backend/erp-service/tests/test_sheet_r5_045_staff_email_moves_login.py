"""Principal TEST 2 BUG-045: changing an employee's email changes their login details.

Employee Search saved the new address on the staff row only. Sign-in is by
email and the login lives in auth-service, so the employee kept signing in
with the old address and Login Details still showed it. Now a linked login is
moved to the new address (auth-service /internal/users/change-email), an
address another login holds is refused, and the record's login email follows.
"""

from __future__ import annotations

import asyncio
import inspect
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

from skolar_common.exceptions import AppError, ConflictError  # noqa: E402

from app import staff_login_email as sle  # noqa: E402
from app.api.routes import people  # noqa: E402

UID = uuid.uuid4()
SCHOOL = str(uuid.uuid4())


class _Db:
    """users / memberships as the queries see them."""

    def __init__(self, login_email: str | None, member: bool = True, taken: bool = False) -> None:
        self.login_email, self.member, self.taken = login_email, member, taken

    async def execute(self, stmt, *_a, **_k):
        if "FROM memberships" in str(stmt):
            # The roles the login holds here: a teacher's.
            roles = ["teacher"] if self.member else []
            return NS(scalars=lambda: NS(all=lambda: roles))
        row = (self.login_email,) if self.login_email is not None else None
        return NS(first=lambda: row)

    async def scalar(self, stmt, params):
        sql = str(stmt)
        if "FROM users" in sql:
            return 1 if self.taken else None
        raise AssertionError(sql)


def _row(**kw):
    base = dict(user_id=UID, email="old.teacher@school.in", profile={"loginEmail": "old.teacher@school.in", "username": "old.teacher@school.in"})
    base.update(kw)
    return NS(**base)


def _plan(row, new, db):
    return asyncio.run(sle.plan_login_email_change(db, row, new, SCHOOL))


def test_sheet_r5_045_a_changed_email_plans_the_login_move_lowercased() -> None:
    move = _plan(_row(), "  New.Teacher@School.in ", _Db("old.teacher@school.in"))
    assert move == sle.LoginMove(
        user_id=str(UID), current="old.teacher@school.in", new="new.teacher@school.in", school_id=SCHOOL,
    )


def test_sheet_r5_045_an_address_another_login_holds_is_refused() -> None:
    with pytest.raises(ConflictError, match="another login"):
        _plan(_row(), "taken@school.in", _Db("old.teacher@school.in", taken=True))


@pytest.mark.parametrize("row,db", [
    (_row(user_id=None), _Db("old.teacher@school.in")),                    # no login linked
    (_row(), _Db(None)),                                                   # the login is gone
    (_row(), _Db("old.teacher@school.in", member=False)),                  # not this school's login
    (_row(email="x@school.in", profile={}), _Db("someone@else.in")),       # a login this record never carried
])
def test_nothing_to_move(row, db) -> None:
    assert _plan(row, "new.teacher@school.in", db) is None


def test_the_same_address_in_another_case_is_no_move() -> None:
    assert _plan(_row(), "OLD.Teacher@school.in", _Db("old.teacher@school.in")) is None


def test_the_record_shows_the_new_login() -> None:
    row = _row(profile={"loginEmail": "old.teacher@school.in", "username": "old.teacher@school.in", "role": "Teacher"})
    sle.apply_login_move(row, sle.LoginMove(str(UID), "old.teacher@school.in", "new.teacher@school.in", SCHOOL))
    assert row.email == "new.teacher@school.in"
    assert row.profile == {"loginEmail": "new.teacher@school.in", "username": "new.teacher@school.in", "role": "Teacher"}


class _Client:
    status = 200
    body: dict = {"changed": True}
    sent: dict = {}

    def __init__(self, *a, **k) -> None:
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def post(self, url, json, headers):
        _Client.sent = {"url": url, "json": json, "headers": headers}
        import httpx

        return httpx.Response(_Client.status, json=_Client.body)


def test_the_move_goes_through_the_internal_auth_route(monkeypatch) -> None:
    monkeypatch.setattr(sle.httpx, "AsyncClient", _Client)
    _Client.status, _Client.body = 200, {"changed": True}
    asyncio.run(sle.move_login_email(sle.LoginMove(str(UID), "a@school.in", "b@school.in", SCHOOL)))
    assert _Client.sent["url"].endswith("/internal/users/change-email")
    assert _Client.sent["json"] == {
        "user_id": str(UID), "current_email": "a@school.in", "new_email": "b@school.in",
        # auth refuses a move that does not name the school asking.
        "school_id": SCHOOL,
        # ... and one of a login holding any role but an employee's.
        "allowed_roles": ["accountant", "hr", "staff", "teacher"],
    }
    assert "X-Internal-Token" in _Client.sent["headers"]


def test_a_refusal_from_auth_is_the_edit_failing(monkeypatch) -> None:
    monkeypatch.setattr(sle.httpx, "AsyncClient", _Client)
    _Client.status, _Client.body = 409, {"error": {"code": "conflict", "message": "b@school.in already belongs to another login."}}
    with pytest.raises(ConflictError, match="another login"):
        asyncio.run(sle.move_login_email(sle.LoginMove(str(UID), "a@school.in", "b@school.in", SCHOOL)))
    _Client.status, _Client.body = 500, {}
    with pytest.raises(AppError, match="nothing was saved"):
        asyncio.run(sle.move_login_email(sle.LoginMove(str(UID), "a@school.in", "b@school.in", SCHOOL)))


def test_a_login_this_school_does_not_own_is_refused_as_forbidden(monkeypatch) -> None:
    """auth answers 403 when the login was issued by another school or is shared
    with one: the edit fails with that reason instead of moving someone else's login."""
    from skolar_common.exceptions import ForbiddenError

    monkeypatch.setattr(sle.httpx, "AsyncClient", _Client)
    _Client.status, _Client.body = 403, {"error": {"code": "forbidden", "message": "This login is also used at another school."}}
    with pytest.raises(ForbiddenError, match="another school"):
        asyncio.run(sle.move_login_email(sle.LoginMove(str(UID), "a@school.in", "b@school.in", SCHOOL)))


def test_sheet_r5_045_update_staff_moves_the_login() -> None:
    src = inspect.getsource(people.update_staff)
    plan = src.index("plan_login_email_change(")
    apply_ = src.index("_apply_update(row, body)")
    assert plan < apply_, "the old address is read before the edit overwrites it"
    assert src.index("apply_login_move(row, login_move)") > apply_
    assert src.index("await move_login_email(login_move)") > src.index("await db.flush()")
