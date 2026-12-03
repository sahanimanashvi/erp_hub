"""HOS-076: the Hostel Student Report says who it lists, and how many."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "hostel-report" / "page.tsx"


def test_the_result_states_the_hostel_student_count() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "Only students with a hostel allotment are listed ({allRows.length} hostel student" in source
