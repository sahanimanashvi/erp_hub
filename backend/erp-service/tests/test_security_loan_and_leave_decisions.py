"""Nobody approves their own loan or leave, and a paid-out loan stays a loan.

* loans.py: the HR office could record a loan for themselves and approve it,
  and StaffLoanUpdate.status took any string, so a loan already paid out could
  be set to "rejected" and payroll (which recovers approved and closed loans)
  stopped deducting it. Status changes were not in the audit trail.
* hr.py decide_leave: the HR office could approve their own leave, back-dated
  with Record past leave, turning days absent into paid leave on their payslip.

The principal may still decide their own: a small school has nobody above them.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import date
from pathlib import Path
from types import SimpleNamespace as NS

import pytest
from pydantic import ValidationError

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ConflictError, ForbiddenError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

from app.api.routes import hr, loans  # noqa: E402
from app.schemas import LeaveDecision, StaffLoanUpdate  # noqa: E402

SCHOOL = str(uuid.uuid4())
MY_STAFF = uuid.uuid4()


def _who(role: Role) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role)


@pytest.fixture
def trail(monkeypatch):
    """The audit entries written, and the caller's own staff record = MY_STAFF.

    ``raising=False``: run against the old code, each test then fails on the
    behaviour (a decision taken), not on a name that did not exist yet."""
    written: list[dict] = []

    async def audit(_db, **kw):
        written.append(kw)

    async def me(*_a, **_k):
        return NS(id=MY_STAFF)

    async def nothing(*_a, **_k):
        return None

    monkeypatch.setattr(loans, "record_audit", audit, raising=False)
    monkeypatch.setattr(loans, "resolve_my_staff", me, raising=False)
    monkeypatch.setattr(loans, "notify_staff", nothing)
    monkeypatch.setattr(hr, "record_audit", audit, raising=False)
    monkeypatch.setattr(hr, "_my_staff", me)
    monkeypatch.setattr(hr, "_notify_leave_decision", nothing)
    monkeypatch.setattr(hr.LeaveOut, "model_validate", classmethod(lambda cls, d: d))
    monkeypatch.setattr(hr, "_ser", lambda r: r)
    return written


# --------------------------------------------------------------------- loans
class _LoanDb:
    def __init__(self, row):
        self.row = row

    async def execute(self, *_a, **_k):
        return NS(scalar_one_or_none=lambda: self.row)

    async def commit(self):
        pass


def _loan(status="pending", staff_id=None):
    return NS(id=uuid.uuid4(), staff_id=staff_id or uuid.uuid4(), school_id=SCHOOL, amount=50000, reason=None,
              installments=10, monthly_emi=5000, status=status, requested_at=date(2026, 11, 1),
              approved_at=None, approved_by=None, notes=None)


def _decide_loan(row, status, who):
    return asyncio.run(loans.update_loan(str(row.id), StaffLoanUpdate(status=status), who, _LoanDb(row)))


def test_hr_cannot_approve_their_own_loan(trail):
    row = _loan(staff_id=MY_STAFF)
    with pytest.raises(ForbiddenError):
        _decide_loan(row, "approved", _who(Role.HR))
    assert row.status == "pending" and row.approved_by is None and trail == []


def test_another_member_of_the_office_or_the_principal_approves_it(trail):
    row = _loan()
    hr_officer = _who(Role.HR)
    _decide_loan(row, "approved", hr_officer)
    assert row.status == "approved" and row.approved_by == hr_officer.user_id
    assert trail[0]["action"] == "loan.approved" and trail[0]["entity_id"] == row.id
    own = _loan(staff_id=MY_STAFF)
    _decide_loan(own, "approved", _who(Role.PRINCIPAL))
    assert own.status == "approved"


@pytest.mark.parametrize("before,after", [("approved", "rejected"), ("closed", "approved"),
                                          ("rejected", "approved"), ("closed", "rejected")])
def test_a_decided_loan_cannot_be_turned_back(trail, before, after):
    row = _loan(status=before)
    with pytest.raises(ConflictError):
        _decide_loan(row, after, _who(Role.PRINCIPAL))
    assert row.status == before and trail == []


def test_closing_an_approved_loan_is_recorded(trail):
    row = _loan(status="approved")
    _decide_loan(row, "closed", _who(Role.HR))
    assert row.status == "closed" and [t["action"] for t in trail] == ["loan.closed"]


@pytest.mark.parametrize("status", ["pending", "paid", "anything"])
def test_a_loan_status_is_one_the_payroll_knows(status):
    with pytest.raises(ValidationError):
        StaffLoanUpdate(status=status)


# --------------------------------------------------------------------- leave
class _LeaveRepo:
    row = None

    def __init__(self, _db):
        pass

    async def get(self, _id):
        return _LeaveRepo.row

    async def update(self, r, **kw):
        for k, v in kw.items():
            setattr(r, k, v)


def _leave(staff_id=None):
    return NS(id=uuid.uuid4(), status="pending", staff_id=staff_id or uuid.uuid4(), school_id=SCHOOL,
              leave_type="casual", from_date=date(2026, 11, 2), to_date=date(2026, 11, 6), days=5)


def _decide_leave(monkeypatch, row, who, status="approved"):
    _LeaveRepo.row = row
    monkeypatch.setattr(hr, "LeaveRequestRepository", _LeaveRepo)
    return asyncio.run(hr.decide_leave(str(row.id), LeaveDecision(status=status), principal=who, db=None))


@pytest.mark.parametrize("role", [Role.HR, Role.STAFF, Role.TEACHER])
def test_nobody_but_the_principal_decides_their_own_leave(monkeypatch, trail, role):
    row = _leave(staff_id=MY_STAFF)
    with pytest.raises(ForbiddenError):
        _decide_leave(monkeypatch, row, _who(role))
    assert row.status == "pending" and trail == []


def test_a_leave_decision_is_in_the_audit_trail(monkeypatch, trail):
    row = _leave()
    _decide_leave(monkeypatch, row, _who(Role.HR))
    assert row.status == "approved"
    assert trail[0]["action"] == "leave.approved" and trail[0]["entity_id"] == row.id
    own = _leave(staff_id=MY_STAFF)
    _decide_leave(monkeypatch, own, _who(Role.PRINCIPAL), status="rejected")
    assert own.status == "rejected" and trail[-1]["action"] == "leave.rejected"
