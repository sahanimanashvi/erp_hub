"""Principal bug sheet, round 2, BUG-355: "Lack of Logical Date Validation &
Future/Past Range Restrictions in Filter Section" (Student Communication).

The first fix (#1035) stopped future days and From after To, but the past had
no limit and dates were compared as text, so a year typed as 20255 sorted
before today and was taken. Now each end must be a real YYYY-MM-DD day, no more
than five years back (the pickers' min, and the same rule and words on the
server: comm-service tests/test_sheet_r2_355_send_log_past_floor.py).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website" / "portals" / "principal"
LIB = (WEB / "lib" / "communication.ts").read_text(encoding="utf-8")
LOG = (WEB / "components" / "SendLog.tsx").read_text(encoding="utf-8")
ROUTE = (ERP / "backend" / "comm-service" / "app" / "api" / "routes" / "outbound.py").read_text(encoding="utf-8")


def test_a_past_floor_on_both_sides() -> None:
    assert "export const SEND_LOG_YEARS_BACK = 5;" in LIB
    assert "SEND_LOG_YEARS_BACK = 5" in ROUTE
    for end in ("From", "To"):
        assert f"The {end} date can be at most ${{SEND_LOG_YEARS_BACK}} years back." in LIB
        assert f"The {end} date can be at most {{SEND_LOG_YEARS_BACK}} years back." in ROUTE


def test_only_real_days_are_compared() -> None:
    assert r"if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;" in LIB
    assert 'if (from && !isRealDay(from)) return "The From date is not a real date. Pick it from the calendar.";' in LIB
    # The shape is checked before any comparison.
    assert LIB.index("isRealDay(from)") < LIB.index("from > today")


def test_the_pickers_stop_at_the_floor() -> None:
    assert "min={range.earliest}" in LOG
    assert "min={range.from && range.from > range.earliest ? range.from : range.earliest}" in LOG
    assert "max={range.today}" in LOG
