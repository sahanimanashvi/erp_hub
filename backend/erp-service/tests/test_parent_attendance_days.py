"""Parent BUG-014 to BUG-018: a month of school days; Sundays and holidays are no
school day unless the school held one."""

from __future__ import annotations

import os
import sys
from datetime import date
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.attendance_days import month_span, register  # noqa: E402

NOV = date(2026, 11, 1)          # a Sunday
TODAY = date(2026, 11, 6)        # Friday
MON_FRI = {0, 1, 2, 3, 4}


def _month(**kw):
    base = dict(today=TODAY, weekdays=MON_FRI, closed={}, daily={}, periods={})
    base.update(kw)
    return register(*month_span("2026-11", TODAY), **base)


def test_unmarked_school_days_show_as_not_marked():
    out = _month(daily={date(2026, 11, 2): "present", date(2026, 11, 5): "present"})
    by = {d["date"]: d["status"] for d in out["days"]}
    assert by["2026-11-03"] == by["2026-11-04"] == by["2026-11-06"] == "not_marked"
    assert out["school_days"] == 5 and out["marked"] == 2 and out["not_marked"] == 3
    assert out["percent"] == 100  # of the days marked, and the page says so
    assert "2026-11-07" not in by  # no future days


def test_a_holiday_explains_the_gap_and_is_not_a_school_day():
    out = _month(closed={date(2026, 11, 4): "Diwali"})
    hol = next(d for d in out["days"] if d["date"] == "2026-11-04")
    assert hol["status"] == "holiday" and hol["holiday"] == "Diwali"
    assert out["school_days"] == 4


def test_an_unmarked_sunday_is_no_school_day():
    out = _month()
    assert "2026-11-01" not in {d["date"] for d in out["days"]}
    assert out["school_days"] == 5


def test_a_sunday_the_school_held_counts_as_an_extra_day():
    out = _month(daily={NOV: "present"})
    sun = next(d for d in out["days"] if d["date"] == "2026-11-01")
    assert sun["extra"] == "Sunday" and sun["status"] == "present"
    assert out["marked"] == 1 and out["school_days"] == 6


def test_periods_missed_inside_a_present_day_are_visible():
    p = [{"period_no": 2, "subject": "GK", "status": "absent"}, {"period_no": 1, "subject": "English", "status": "present"}]
    out = _month(daily={date(2026, 11, 5): "present"}, periods={date(2026, 11, 5): p})
    day = next(d for d in out["days"] if d["date"] == "2026-11-05")
    assert [x["subject"] for x in day["periods"]] == ["English", "GK"]
    assert out["periods_held"] == 2 and out["periods_attended"] == 1 and out["periods_percent"] == 50
    assert out["days_with_missed_periods"] == 1


def test_month_span():
    assert month_span("2026-12", TODAY) == (date(2026, 12, 1), date(2026, 12, 31))
    assert month_span(None, TODAY) == (date(2026, 11, 1), date(2026, 11, 30))
    with pytest.raises(ValueError):
        month_span("2026-13", TODAY)

