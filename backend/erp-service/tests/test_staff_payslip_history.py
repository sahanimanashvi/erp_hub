"""GET /payroll/payslips?staff_id= : one employee's payslips for every month.

The employee profile's Salary Payments tab shows, month by month, whether the
salary was paid. ?month= alone keeps its old behaviour; neither is a 422.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from fastapi import HTTPException  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402

from app.api.routes import hr  # noqa: E402
from app.models import Payslip  # noqa: E402


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return iter(self._rows)


class _DB:
    def __init__(self, rows=()):
        self.rows = list(rows)
        self.statements = []

    async def execute(self, q):
        self.statements.append(q)
        return _Result(self.rows)


def _sql(q) -> str:
    return str(q.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))


def _slip(staff_id, month, status="paid", paid_at=None):
    return Payslip(
        id=uuid.uuid4(), school_id=uuid.uuid4(), run_id=uuid.uuid4(), staff_id=staff_id, month=month,
        basic=20000, allowances=5000, deductions=1000, net=24000, status=status, paid_at=paid_at,
        lines=[], employer={}, lop_days=0, arrears=0,
    )


def _run(coro):
    return asyncio.run(coro)


def test_staff_id_lists_that_employee_newest_first_with_paid_at():
    sid = uuid.uuid4()
    when = datetime(2026, 10, 31, 10, 0, tzinfo=timezone.utc)
    db = _DB([_slip(sid, "2026-10", paid_at=when), _slip(sid, "2026-09", status="pending")])
    out = _run(hr.list_payslips(month=None, staff_id=sid, _=SimpleNamespace(), db=db))
    sql = _sql(db.statements[0])
    assert f"payslips.staff_id = '{sid}'" in sql
    assert "ORDER BY payslips.month DESC" in sql
    assert "payslips.month =" not in sql
    assert [o.month for o in out] == ["2026-10", "2026-09"]
    assert out[0].paid_at == when and out[1].paid_at is None
    assert out[1].status == "pending"


def test_month_alone_is_unchanged():
    db = _DB()
    _run(hr.list_payslips(month="2026-10", staff_id=None, _=SimpleNamespace(), db=db))
    sql = _sql(db.statements[0])
    assert "payslips.month = '2026-10'" in sql
    assert "staff_id" not in sql.split("WHERE", 1)[1]


def test_both_narrow_to_one_slip():
    sid = uuid.uuid4()
    db = _DB()
    _run(hr.list_payslips(month="2026-10", staff_id=sid, _=SimpleNamespace(), db=db))
    sql = _sql(db.statements[0])
    assert "payslips.month = '2026-10'" in sql and f"payslips.staff_id = '{sid}'" in sql


def test_neither_is_refused():
    with pytest.raises(HTTPException) as e:
        _run(hr.list_payslips(month=None, staff_id=None, _=SimpleNamespace(), db=_DB()))
    assert e.value.status_code == 422
