"""XP-069: a student given a bed under Rooms & Beds is on the Hostel Student Report.

The report read hostel fields off the student's profile, which Rooms & Beds never
writes, so it answered "No data" with beds allocated.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "hostel-report" / "page.tsx"
)


def test_the_report_reads_the_allocations() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "api.hostelResidents()" in source
    assert "bedOf.has(s.id)" in source
    assert "[studentsQ.data, residentsQ.data, sectionClass]" in source
