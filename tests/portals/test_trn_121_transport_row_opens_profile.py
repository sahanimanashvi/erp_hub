"""TRN-121: clicking a row of the Transport Student Search opens that student's profile."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "transport-report" / "page.tsx"


def test_the_row_goes_to_the_students_profile_by_id() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "studentId: s.id," in source
    assert "onClick={() => router.push(`/students/${r.studentId}`)}" in source
