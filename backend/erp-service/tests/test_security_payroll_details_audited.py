"""Security regression: a change of salary bank account or PAN leaves a trace.

Employee Payroll Details (PATCH /hr/payroll/details/{id}) and the staff edit's
deep merge of ``profile.payroll`` (PATCH /staff/{id}) both wrote the bank
account, IFSC, PAN, UAN and ESIC number with no audit entry: whoever could edit
staff could point a salary at another account and nothing said so. Every change
is now audited, old -> new, each value masked to its last four characters.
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
from app.api.routes import payroll_files as pf  # noqa: E402
from app.api.routes import people  # noqa: E402
from app.models import Staff  # noqa: E402
from app.schemas import StaffUpdate  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())
HR = Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.HR)
OLD_BANK = {"holder": "Asha Rao", "account_no": "111122223333", "ifsc": "SBIN0001234", "pay_mode": "bank"}
STATUTORY = {"pf": False, "esi": False, "tds": False, "pan": "ABCPE1234F"}


def _employee() -> Staff:
    return Staff(
        id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), user_id=None, employee_no="EMP-4",
        first_name="Asha", last_name="Rao", email=None, phone=None, designation="Teacher",
        status="active", profile={"payroll": {"bank": dict(OLD_BANK), "statutory": dict(STATUTORY)}},
    )


class _Db:
    """The employee; no other employees, no custom fields."""

    def __init__(self, row) -> None:
        self.row = row

    async def get(self, _model, _id):
        return self.row

    async def execute(self, *_a, **_k):
        return NS(scalar_one_or_none=lambda: self.row, scalars=lambda: iter([]))

    async def flush(self) -> None:
        pass

    async def refresh(self, _row) -> None:
        pass


@pytest.fixture
def audits(monkeypatch):
    seen: list[dict] = []

    async def _record(_db, **kw):
        seen.append(kw)

    monkeypatch.setattr(pf, "record_audit", _record)
    return seen


def _check_one(audits: list[dict], row: Staff) -> str:
    [entry] = audits
    assert entry["action"] == "staff.payroll_details"
    assert entry["entity_type"] == "staff" and entry["entity_id"] == row.id
    assert entry["school_id"] == SCHOOL and entry["actor_user_id"] == HR.user_id
    summary = entry["summary"]
    # Masked: the full old and new numbers never reach the audit trail.
    assert "111122223333" not in summary and "999988887777" not in summary
    return summary


def test_payroll_details_audits_a_new_account_number(audits) -> None:
    row = _employee()
    body = pf.DetailsIn.model_validate({"bank": {**OLD_BANK, "account_no": "999988887777"}})
    asyncio.run(pf.save_details(str(row.id), body, HR, _Db(row)))
    summary = _check_one(audits, row)
    assert "account number ••••3333 → ••••7777" in summary
    assert "Asha Rao (EMP-4)" in summary


def test_the_staff_edit_audits_a_bank_change_made_through_the_profile(audits) -> None:
    row = _employee()
    body = StaffUpdate(profile={"payroll": {"bank": {"account_no": "999988887777", "ifsc": "HDFC0009999"}}})
    asyncio.run(people.update_staff(str(row.id), body, HR, _Db(row)))
    summary = _check_one(audits, row)
    assert "account number ••••3333 → ••••7777" in summary
    assert "IFSC ••••1234 → ••••9999" in summary


def test_a_new_pan_is_audited_too(audits) -> None:
    row = _employee()
    body = pf.DetailsIn.model_validate({"statutory": {**STATUTORY, "pan": "ZZZPE9876Q"}})
    asyncio.run(pf.save_details(str(row.id), body, HR, _Db(row)))
    assert "PAN ••••234F → ••••876Q" in _check_one(audits, row)


def test_a_save_that_changes_nothing_writes_nothing(audits) -> None:
    row = _employee()
    asyncio.run(pf.save_details(str(row.id), pf.DetailsIn.model_validate({"bank": dict(OLD_BANK)}), HR, _Db(row)))
    asyncio.run(people.update_staff(str(row.id), StaffUpdate(profile={"department": "Science"}), HR, _Db(row)))
    assert audits == []
