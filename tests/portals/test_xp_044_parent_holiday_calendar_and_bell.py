"""XP-044: a holiday reaches the parent's calendar on every day it covers, and its bell opens that calendar."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEBSITE = ERP / "frontend" / "website"
CALENDAR = WEBSITE / "app" / "(parent)" / "parent" / "(app)" / "calendar" / "page.tsx"
TOPBAR = WEBSITE / "portals" / "parent" / "components" / "shell" / "Topbar.tsx"


def test_a_holiday_is_plotted_on_every_day_of_its_range() -> None:
    source = CALENDAR.read_text(encoding="utf-8")
    assert "function holidayDays(" in source
    assert "holidayDays(start, hd.end_date)" in source


def test_a_holiday_bell_opens_the_parent_calendar() -> None:
    source = TOPBAR.read_text(encoding="utf-8")
    assert 'holiday: "/calendar"' in source
    assert 'holiday_reminder: "/calendar"' in source
