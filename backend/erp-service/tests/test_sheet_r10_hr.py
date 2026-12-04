"""Bug sheet round 10, Principal Portal > HR (server side).

BUG-21  Employee Payroll Details: "UAN and PAN mandatory". PAN is now required of
        every employee (was: while TDS applies), its format check kept. UAN stays
        required while PF applies: an employee outside PF has no UAN. Like the
        other rules there, a save is judged on what it changes: any statutory
        change (clearing the PAN included) must leave a PAN on file; a bank-only
        correction of a record saved before the rule is not refused for it.
BUG-98  Leave: round 9 refused every past from-date, the office's Add Employee
        Leave included, so HR could not record a sick day after the fact. Now
        POST /api/erp/hr/leave (STAFF_WRITE) takes a past day when the request
        says ``backdated: true`` ("Record past leave"), back to the start of the
        current session; self-service leave still refuses a past day.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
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

from skolar_common.exceptions import AppError, ForbiddenError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Principal, Role  # noqa: E402

from app.api.routes import hr  # noqa: E402
from app.api.routes import payroll_files as pf  # noqa: E402
from app.schemas import LeaveApply, LeaveCreate  # noqa: E402

PAN = "ABCPE1234F"


# ================================================================ BUG-21 ======
def _staff(**payroll):
    return types.SimpleNamespace(id=uuid.uuid4(), first_name="Asha", last_name="Rao", employee_no="E1",
                                 designation="Teacher", profile={"payroll": payroll})


class _OthersDb:
    """_check_details' one query: the other employees (none here)."""

    async def execute(self, *_a, **_k):
        return types.SimpleNamespace(scalars=lambda: iter([]))


def _check(payroll: dict, changed=None) -> None:
    asyncio.run(pf._check_details(_OthersDb(), _staff(**payroll), payroll, changed=changed))


def test_pan_is_required_with_tds_unticked() -> None:
    # Before round 10 unticking TDS made the PAN optional.
    with pytest.raises(AppError, match="PAN"):
        _check({"statutory": {"pf": False, "esi": False, "tds": False}}, changed={("statutory", "tds")})


def test_pan_is_required_on_a_full_check() -> None:
    with pytest.raises(AppError, match="required for every employee"):
        _check({"statutory": {"pf": False, "esi": False, "tds": False}})


def test_a_pan_cannot_be_cleared() -> None:
    with pytest.raises(AppError, match="PAN"):
        _check({"statutory": {"pf": False, "esi": False, "pan": None}}, changed={("statutory", "pan")})


@pytest.mark.parametrize("field", ["regime", "pt", "declared_80c", "uan"])
def test_any_statutory_change_needs_a_pan_on_file(field) -> None:
    st = {"pf": False, "esi": False, "uan": "100200300400"}
    with pytest.raises(AppError, match="PAN"):
        _check({"statutory": st}, changed={("statutory", field)})


def test_a_bank_only_edit_of_a_record_without_pan_is_not_refused_for_it() -> None:
    _check({"statutory": {"pf": False, "esi": False},
            "bank": {"holder": "Asha Rao", "account_no": "987654321", "ifsc": "HDFC0001234"}},
           changed={("bank", "ifsc")})


def test_with_a_pan_and_pf_unticked_no_uan_is_needed() -> None:
    _check({"statutory": {"pf": False, "esi": False, "tds": False, "pan": PAN}})


def test_uan_still_follows_pf() -> None:
    with pytest.raises(AppError, match="UAN"):
        _check({"statutory": {"esi": False, "pan": PAN}})


def test_the_pan_format_check_is_kept() -> None:
    with pytest.raises(AppError, match="5 letters, 4 digits and a letter"):
        pf.check_formats({"statutory": {"pan": "ABCD1234F"}}, {("statutory", "pan")})


def test_statutory_fields_cover_every_statutory_box() -> None:
    assert {k for _, k in pf.STATUTORY_FIELDS} == set(pf.Statutory.model_fields)


class _SaveDb:
    """save_details: first the employee, then _check_details' other employees."""

    def __init__(self, staff) -> None:
        self.staff, self.calls, self.flushed = staff, 0, False

    async def execute(self, *_a, **_k):
        self.calls += 1
        if self.calls == 1:
            return types.SimpleNamespace(scalar_one_or_none=lambda: self.staff)
        return types.SimpleNamespace(scalars=lambda: iter([]))

    async def flush(self):
        self.flushed = True


def _save(staff, body: dict):
    db = _SaveDb(staff)
    office = Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=Role.HR)
    out = asyncio.run(pf.save_details(str(staff.id), pf.DetailsIn.model_validate(body), principal=office, db=db))
    return out, db


def test_the_api_refuses_a_statutory_save_without_a_pan() -> None:
    old = _staff(statutory={"pf": False, "esi": False})
    with pytest.raises(AppError, match="PAN"):
        _save(old, {"statutory": {"pf": False, "esi": False, "tds": False}})


def test_the_api_saves_a_bank_correction_on_an_old_record_without_a_pan() -> None:
    old = _staff(statutory={"pf": False, "esi": False},
                 bank={"holder": "Asha Rao", "account_no": "987654321", "ifsc": "HDFC0001234"})
    out, db = _save(old, {"statutory": {"pf": False, "esi": False},
                          "bank": {"holder": "Asha Rao", "account_no": "987654321", "ifsc": "HDFC0004321"}})
    assert db.flushed and out["bank"]["ifsc"] == "HDFC0004321"


def test_the_api_saves_with_a_pan() -> None:
    old = _staff(statutory={"pf": False, "esi": False})
    out, _ = _save(old, {"statutory": {"pf": False, "esi": False, "tds": False, "pan": "abcpe1234f"}})
    assert out["statutory"]["pan"] == PAN


# ================================================================ BUG-98 ======
IST = ZoneInfo("Asia/Kolkata")
TODAY = date(2026, 11, 27)
NOW = datetime(2026, 11, 27, 9, 0, tzinfo=IST)
SESSION_START = date(2026, 4, 1)
SCHOOL = uuid.uuid4()
WHO = NS(user_id=uuid.uuid4(), school_id=SCHOOL, active_school_id=SCHOOL)


def test_the_floor_is_the_current_session_start() -> None:
    assert hr.backdated_floor(SESSION_START, TODAY) == SESSION_START


def test_without_a_dated_session_the_floor_is_the_first_of_january() -> None:
    assert hr.backdated_floor(None, TODAY) == date(2026, 1, 1)
    # A "current" session dated in the future does not open the whole past.
    assert hr.backdated_floor(date(2027, 4, 1), TODAY) == date(2026, 1, 1)


def _add(monkeypatch, start: date, **extra):
    async def check(db, **kw):
        raise RuntimeError("reached the balance check")  # stop before the insert

    async def session_start(db):
        return SESSION_START

    monkeypatch.setattr(hr, "school_now", lambda: NOW)
    monkeypatch.setattr(hr, "_check_leave", check)
    monkeypatch.setattr(hr, "_current_session_start", session_start)
    body = LeaveCreate(staff_id=str(uuid.uuid4()), leave_type="sick", from_date=start, to_date=start, **extra)
    asyncio.run(hr.create_leave(body, principal=WHO, db=None))


def test_a_past_day_without_the_tick_is_still_refused(monkeypatch) -> None:
    with pytest.raises(AppError, match="Record past leave"):
        _add(monkeypatch, TODAY - timedelta(days=2))


def test_the_tick_records_a_past_sick_day(monkeypatch) -> None:
    with pytest.raises(RuntimeError, match="reached the balance check"):
        _add(monkeypatch, TODAY - timedelta(days=2), backdated=True)
    with pytest.raises(RuntimeError, match="reached the balance check"):
        _add(monkeypatch, SESSION_START, backdated=True)


def test_the_tick_stops_at_the_session_start(monkeypatch) -> None:
    with pytest.raises(AppError, match="01 Apr 2026, the start of the current session"):
        _add(monkeypatch, SESSION_START - timedelta(days=1), backdated=True)


def test_the_tick_changes_nothing_for_today_or_later(monkeypatch) -> None:
    for extra in ({}, {"backdated": True}):
        with pytest.raises(RuntimeError, match="reached the balance check"):
            _add(monkeypatch, TODAY, **extra)


def test_back_dated_leave_is_filed_as_office_added_leave_is(monkeypatch) -> None:
    """Pending, like every leave the office adds today: the approval screens decide it."""
    made = {}

    class _Repo:
        def __init__(self, db):
            pass

        async def create(self, **kw):
            made.update(kw)
            return NS(**kw)

    async def ok(db, **kw):
        return None

    async def session_start(db):
        return SESSION_START

    monkeypatch.setattr(hr, "school_now", lambda: NOW)
    monkeypatch.setattr(hr, "_check_leave", ok)
    monkeypatch.setattr(hr, "_current_session_start", session_start)
    monkeypatch.setattr(hr, "LeaveRequestRepository", _Repo)
    monkeypatch.setattr(hr, "active_school_id", lambda p: SCHOOL)
    monkeypatch.setattr(hr.LeaveOut, "model_validate", classmethod(lambda cls, d: d))
    monkeypatch.setattr(hr, "_ser", lambda r: r)
    day = TODAY - timedelta(days=3)
    body = LeaveCreate(staff_id=str(uuid.uuid4()), leave_type="sick", from_date=day, to_date=day, backdated=True)
    asyncio.run(hr.create_leave(body, principal=WHO, db=None))
    assert made["status"] == "pending" and made["from_date"] == day and made["days"] == 1


def test_only_the_office_route_reads_the_flag() -> None:
    assert LeaveCreate.model_fields["backdated"].default is False
    # Self-service leave has no such field: a sent `backdated` is dropped.
    assert "backdated" not in LeaveApply.model_fields
    sent = LeaveApply.model_validate({"from_date": "2026-11-20", "to_date": "2026-11-20", "backdated": True})
    assert not hasattr(sent, "backdated")


def test_self_service_leave_still_refuses_a_past_day(monkeypatch) -> None:
    async def my_staff(principal, db, provision=False):
        return NS(id=uuid.uuid4())

    async def hours(db):
        return NS(start=datetime(2026, 1, 1, 8).time(), end=datetime(2026, 1, 1, 15).time())

    monkeypatch.setattr(hr, "_my_staff", my_staff)
    monkeypatch.setattr(hr, "school_now", lambda: NOW)
    monkeypatch.setattr(hr, "school_hours", hours)
    body = LeaveApply.model_validate({"from_date": str(TODAY - timedelta(days=1)), "to_date": str(TODAY),
                                      "backdated": True})
    with pytest.raises(AppError, match="past date"):
        asyncio.run(hr.apply_my_leave(body, principal=WHO, db=None))


def _principal(role: Role) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=str(SCHOOL), role=role,
                     permissions=frozenset(ROLE_PERMISSIONS[role]))


def test_the_office_route_needs_staff_write() -> None:
    route = next(r for r in hr.router.routes if r.path == "/api/erp/hr/leave" and "POST" in r.methods)
    assert any(d.call is hr._edit for d in route.dependant.dependencies)
    asyncio.run(hr._edit(principal=_principal(Role.PRINCIPAL)))
    for role in (Role.TEACHER, Role.PARENT, Role.STUDENT):
        with pytest.raises(ForbiddenError):
            asyncio.run(hr._edit(principal=_principal(role)))
