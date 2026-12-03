"""Principal sheet BUG-132: a stay ended with its session keeps the session's last day.

The sweep stores to_date as the leaving day (the session's last day + 1), the meaning a
check-out gives it, so Hostel Fees bills all of March and nothing of April."""

from __future__ import annotations

import asyncio
import os
from datetime import date
from decimal import Decimal
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes import fee_hostel  # noqa: E402

# Ended with 2025-26 (last day 31 Mar 2026): to_date is 1 Apr, the leaving day.
STAY = SimpleNamespace(sid="s1", from_date=date(2025, 6, 1), to_date=date(2026, 4, 1), monthly_fee=Decimal("3100"),
                       room_fee=None, mess_fee=None,  # one fee, as a stay from before the room/mess split
                       meal_plan=None, block="A", room_no="1", bed_no=1, first_name="Asha", last_name="Rao", admission_no="A1")


class _DB:
    async def execute(self, stmt, params=None):
        rows = [STAY] if "FROM hostel_allocations" in str(stmt) else []
        return SimpleNamespace(all=lambda: rows)


def _rows(month: str):
    return asyncio.run(fee_hostel._rows(_DB(), month, True))


def test_the_sessions_last_month_is_billed_in_full():
    (r,) = _rows("2026-03")
    assert r["days"] == 31 and r["amount"] == 3100.0


def test_nothing_is_billed_after_the_session():
    assert all(r["amount"] == 0 for r in _rows("2026-04"))
