"""Parent BUG-074 and BUG-075: leave covers a month at most. It used to be allowed to
start a week back (BUG-074); Parent TEST 2 BUG-04 made it start today at the earliest."""

from __future__ import annotations

import os
import sys
from datetime import date, timedelta
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.student_leave import leave_dates_problem  # noqa: E402

TODAY = date(2026, 11, 16)


def test_leave_dates():
    assert leave_dates_problem(TODAY, TODAY, TODAY) is None
    assert leave_dates_problem(TODAY + timedelta(days=1), TODAY + timedelta(days=30), TODAY) is None
    # No day back at all now (Parent TEST 2 BUG-04), not even yesterday.
    assert "past date" in leave_dates_problem(TODAY - timedelta(days=1), TODAY, TODAY)
    assert "past date" in leave_dates_problem(TODAY - timedelta(days=8), TODAY, TODAY)
    assert "30 days" in leave_dates_problem(TODAY, date(2027, 12, 31), TODAY)
    assert "before the start" in leave_dates_problem(TODAY + timedelta(days=2), TODAY + timedelta(days=1), TODAY)
