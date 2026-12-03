"""The employee profile's Salary tab: one employee's payslips, newest first,
with when each was paid. The payslip list took only a month and never said
when a slip was released, so "has he been paid?" had no answer on the profile."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import HTTPException  # noqa: E402
from skolar_common.exceptions import NotFoundError  # noqa: E402

from app.api.routes import hr  # noqa: E402
from app.schemas import PayslipOut  # noqa: E402


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return iter(self._rows)


class _DB:
    def __init__(self, rows):
        self.rows, self.queries = rows, []

    async def execute(self, q, *_a, **_k):
        self.queries.append(str(q))
        return _Rows(self.rows)


def test_a_month_or_an_employee_is_needed():
    with pytest.raises(HTTPException) as e:
        asyncio.run(hr.list_payslips(month=None, staff_id=None, _=None, db=_DB([])))
    assert e.value.status_code == 422


def test_a_malformed_employee_id_is_refused():
    with pytest.raises(NotFoundError):
        asyncio.run(hr.list_payslips(month=None, staff_id="not-a-uuid", _=None, db=_DB([])))


def test_one_employees_slips_newest_first():
    db = _DB([])
    asyncio.run(hr.list_payslips(month=None, staff_id=str(uuid.uuid4()), _=None, db=db))
    sql = db.queries[0].lower()
    assert "payslips.staff_id" in sql
    assert "payslips.month =" not in sql
    assert "order by payslips.month desc" in sql


def test_a_slip_says_when_it_was_paid():
    paid = datetime(2026, 11, 3, 10, 0, tzinfo=UTC)
    out = PayslipOut.model_validate({
        "id": str(uuid.uuid4()), "run_id": str(uuid.uuid4()), "staff_id": str(uuid.uuid4()),
        "month": "2026-10", "basic": 30000, "allowances": 5000, "deductions": 2000, "net": 33000,
        "status": "paid", "paid_at": paid,
    })
    assert out.paid_at == paid
    pending = PayslipOut.model_validate({
        "id": str(uuid.uuid4()), "run_id": str(uuid.uuid4()), "staff_id": str(uuid.uuid4()),
        "month": "2026-11", "basic": 30000, "allowances": 5000, "deductions": 2000, "net": 33000,
        "status": "pending",
    })
    assert pending.paid_at is None
