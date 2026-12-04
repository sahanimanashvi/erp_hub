"""Bug sheet round 9, Principal Portal > HR & Payroll - Leave (server side).

BUG-89  approving an employee's leave rang nothing on their portal.
BUG-90  dates the server writes read "2026-11-26" beside screens showing "26 Nov 2026".
BUG-91  the approval screens need each employee's taken and remaining leave.
BUG-93  unpaid leave assigned 20 had no balance.
BUG-95  a casual count set on Leave Assign never reached the teacher's portal.
BUG-98  no leave form takes a past date, the office's Add Employee Leave included.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace as NS
from zoneinfo import ZoneInfo

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import hr  # noqa: E402
from app.school_clock import day_text  # noqa: E402
from app.schemas import LeaveCreate, LeaveDecision  # noqa: E402

IST = ZoneInfo("Asia/Kolkata")
TODAY = date(2026, 11, 27)
NOW = datetime(2026, 11, 27, 9, 0, tzinfo=IST)
SCHOOL = uuid.uuid4()
WHO = NS(user_id=uuid.uuid4(), school_id=SCHOOL, active_school_id=SCHOOL, role=None)


def _req(code, status, days):
    return NS(leave_type=code, status=status, days=days)


# --------------------------------------------------------------- balances ----
def test_bug_93_95_balance_uses_leave_assign_then_the_default_and_covers_unpaid():
    rows = {r["code"]: r for r in hr.balance_rows(
        hr.DEFAULT_LEAVE_TYPES,
        {"Casual Leave": 9},  # Leave Assign keys counts by display name
        [_req("casual", "approved", 2), _req("casual", "pending", 1), _req("unpaid", "approved", 3)],
    )}
    assert rows["casual"] == {"code": "casual", "name": "Casual Leave", "paid": True, "assigned": 9,
                              "taken": 2, "pending": 1, "used": 3, "balance": 6}
    assert rows["sick"]["assigned"] == 6 and rows["sick"]["balance"] == 6  # default_days
    # Unpaid assigned 20 has a balance, not "—" (BUG-93).
    assert rows["unpaid"]["paid"] is False and rows["unpaid"]["balance"] == 17


def test_disabled_types_have_no_balance_row():
    types = [{"code": "casual", "name": "Casual Leave", "paid": True, "default_days": 6, "enabled": False},
             {"code": "duty", "name": "Duty Leave", "paid": True, "default_days": 3}]
    assert [r["code"] for r in hr.balance_rows(types, {}, [])] == ["duty"]


def test_bug_95_my_balance_answers_for_the_caller_alone(monkeypatch):
    me = NS(id=uuid.uuid4())
    asked = {}

    async def my_staff(principal, db, provision=False):
        return me

    async def balances(db, staff_ids, year):
        asked["ids"], asked["year"] = staff_ids, year
        return {str(me.id): hr.balance_rows(hr.DEFAULT_LEAVE_TYPES, {"Casual Leave": 12}, [])}

    monkeypatch.setattr(hr, "_my_staff", my_staff)
    monkeypatch.setattr(hr, "_balances", balances)
    monkeypatch.setattr(hr, "school_now", lambda: NOW)
    out = asyncio.run(hr.my_leave_balance(principal=WHO, db=None))
    assert asked == {"ids": [str(me.id)], "year": 2026}
    assert next(b for b in out if b.code == "casual").assigned == 12


def test_bug_91_balances_refuses_an_id_that_is_not_one():
    class _DB:
        async def execute(self, q):  # pragma: no cover - never reached
            raise AssertionError("queried with a bad id")

    async def setting(db, key):
        return {}

    hr_setting = hr._setting
    try:
        hr._setting = setting
        with pytest.raises(AppError):
            asyncio.run(hr._balances(_DB(), ["not-a-uuid"], 2026))
    finally:
        hr._setting = hr_setting


# ----------------------------------------------------------- notification ----
def test_bug_89_90_decision_text_names_the_type_and_reads_dd_mon_yyyy():
    title, body = hr.leave_decision_text("approved", "Casual Leave", date(2026, 11, 26), date(2026, 11, 28))
    assert title == "Casual Leave approved"
    assert body == "Your casual leave for 26 Nov 2026 to 28 Nov 2026 has been approved."
    title, body = hr.leave_decision_text("rejected", "Sick Leave", date(2026, 12, 1), date(2026, 12, 1))
    assert title == "Sick Leave not approved" and "01 Dec 2026" in body
    assert day_text(date(2026, 9, 5)) == "05 Sep 2026"


def _decide(monkeypatch, before: str, after: str):
    row = NS(id=uuid.uuid4(), status=before, staff_id=uuid.uuid4(), school_id=SCHOOL, leave_type="casual",
             from_date=TODAY, to_date=TODAY)
    told = []

    class _Repo:
        def __init__(self, db):
            pass

        async def get(self, _id):
            return row

        async def update(self, r, **kw):
            for k, v in kw.items():
                setattr(r, k, v)

    async def notify(db, principal, r):
        told.append(r.status)

    async def nobody(*_a, **_k):
        return None

    monkeypatch.setattr(hr, "LeaveRequestRepository", _Repo)
    monkeypatch.setattr(hr, "_notify_leave_decision", notify)
    # The decider has no staff record of their own here, and the audit trail is
    # not what this test is about (test_security_loan_and_leave_decisions).
    monkeypatch.setattr(hr, "_my_staff", nobody)
    monkeypatch.setattr(hr, "record_audit", nobody)
    monkeypatch.setattr(hr.LeaveOut, "model_validate", classmethod(lambda cls, d: d))
    monkeypatch.setattr(hr, "_ser", lambda r: r)
    asyncio.run(hr.decide_leave(str(row.id), LeaveDecision(status=after), principal=WHO, db=None))
    return told


def test_bug_89_approving_rings_the_employee(monkeypatch):
    assert _decide(monkeypatch, "pending", "approved") == ["approved"]
    assert _decide(monkeypatch, "pending", "rejected") == ["rejected"]


def test_bug_89_saving_the_same_decision_again_rings_nothing(monkeypatch):
    assert _decide(monkeypatch, "approved", "approved") == []


def test_bug_89_the_notice_goes_to_the_staff_members_login(monkeypatch):
    login = uuid.uuid4()
    staff = NS(id=uuid.uuid4(), user_id=login)
    row = NS(id=uuid.uuid4(), status="approved", staff_id=staff.id, school_id=SCHOOL, leave_type="casual",
             from_date=date(2026, 11, 30), to_date=date(2026, 11, 30))
    sent = {}

    class _DB:
        async def execute(self, q):
            return NS(scalar_one_or_none=lambda: staff)

    async def setting(db, key):
        return {}

    async def notify_users(db, **kw):
        sent.update(kw)
        return 1

    monkeypatch.setattr(hr, "_setting", setting)
    monkeypatch.setattr(hr, "notify_users", notify_users)
    asyncio.run(hr._notify_leave_decision(_DB(), WHO, row))
    assert sent["user_ids"] == [login] and sent["kind"] == "leave"
    assert sent["title"] == "Casual Leave approved" and "30 Nov 2026" in sent["body"]
    assert sent["exclude"] == WHO.user_id


def test_bug_89_no_login_no_notice(monkeypatch):
    staff = NS(id=uuid.uuid4(), user_id=None)
    row = NS(id=uuid.uuid4(), status="approved", staff_id=staff.id, school_id=SCHOOL, leave_type="casual",
             from_date=TODAY, to_date=TODAY)

    class _DB:
        async def execute(self, q):
            return NS(scalar_one_or_none=lambda: staff)

    async def notify_users(db, **kw):  # pragma: no cover - must not run
        raise AssertionError("notified a staff member with no login")

    monkeypatch.setattr(hr, "notify_users", notify_users)
    asyncio.run(hr._notify_leave_decision(_DB(), WHO, row))


# ------------------------------------------------------------- past dates ----
def _add(monkeypatch, start: date):
    checked = []

    async def check(db, **kw):
        checked.append(kw)
        raise RuntimeError("past the date rule")  # stop before the insert

    monkeypatch.setattr(hr, "school_now", lambda: NOW)
    monkeypatch.setattr(hr, "_check_leave", check)
    body = LeaveCreate(staff_id=str(uuid.uuid4()), leave_type="casual", from_date=start, to_date=start + timedelta(days=1))
    asyncio.run(hr.create_leave(body, principal=WHO, db=None))


def test_bug_98_the_office_cannot_add_leave_from_a_past_day(monkeypatch):
    with pytest.raises(AppError, match="past date"):
        _add(monkeypatch, TODAY - timedelta(days=1))


def test_bug_98_the_office_can_still_add_leave_from_today(monkeypatch):
    with pytest.raises(RuntimeError, match="past the date rule"):
        _add(monkeypatch, TODAY)


def test_rejected_leave_counts_for_nothing():
    rows = {r["code"]: r for r in hr.balance_rows(hr.DEFAULT_LEAVE_TYPES, {}, [_req("sick", "rejected", 4)])}
    assert (rows["sick"]["taken"], rows["sick"]["pending"], rows["sick"]["balance"]) == (0, 0, 6)
