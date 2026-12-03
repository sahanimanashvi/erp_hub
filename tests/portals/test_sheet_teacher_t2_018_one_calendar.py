"""Teacher bug sheet, TEST 2, BUG-018: Academic Calendar and Holiday Calendar
should be one page, like the parent portal.

The Holiday Calendar nav item is gone; /holidays redirects to the Academic
Calendar's Holidays filter (`?show=holiday`), and so do holiday notifications.
The Academic Calendar also shows the papers on the datesheets of the teacher's
classes and the teacher's own meetings, as the parent calendar shows the child's.
"""

from __future__ import annotations

import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
APP = WEB / "app" / "(staff)" / "staff" / "(app)"
NAV = WEB / "portals" / "staff" / "lib" / "nav.ts"
TOPBAR = WEB / "portals" / "staff" / "components" / "shell" / "Topbar.tsx"


def test_holiday_calendar_is_not_a_nav_item() -> None:
    nav = NAV.read_text(encoding="utf-8")
    assert '"/holidays"' not in nav
    assert '{ href: "/academic-calendar", label: "Academic Calendar"' in nav


def test_the_old_route_redirects_to_the_holiday_filter() -> None:
    src = (APP / "holidays" / "page.tsx").read_text(encoding="utf-8")
    assert 'redirect("/academic-calendar?show=holiday")' in src
    assert 'from "@staff/navigation"' in src
    assert '"/holidays"' not in TOPBAR.read_text(encoding="utf-8")


def test_the_calendar_opens_on_the_filter_it_is_sent_to() -> None:
    src = (APP / "academic-calendar" / "page.tsx").read_text(encoding="utf-8")
    assert '.get("show")' in src
    assert "FILTERS.includes(show)" in src


def test_the_calendar_has_exam_papers_and_meetings() -> None:
    src = (APP / "academic-calendar" / "page.tsx").read_text(encoding="utf-8")
    assert "api.formalExams({ section_id: o.sectionId })" in src
    assert "api.examPapers(e.id)" in src
    assert "api.ptmMeetings()" in src
    assert 'source: "exam"' in src and 'source: "ptm"' in src
    assert '{tab("exam", "Exams")}' in src and '{tab("ptm", "Meetings")}' in src
