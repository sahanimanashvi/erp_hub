"""XP-045: the principal dashboard's Upcoming Events lists the school's events."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "dashboard" / "page.tsx"


def test_the_panel_reads_the_academic_calendar() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "No events module connected yet." not in source
    assert "api.academicCalendar()" in source
    assert "upcoming.map((e) =>" in source
