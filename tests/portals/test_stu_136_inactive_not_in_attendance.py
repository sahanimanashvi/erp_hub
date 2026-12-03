"""STU-136: a pupil marked inactive (a leaver) is not on the attendance register, where
they were pre-set to Present, and is not counted as enrolled on the attendance dashboard."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
ATT = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "attendance"
ADD = (ATT / "student" / "page.tsx").read_text(encoding="utf-8")
DASH = (ATT / "page.tsx").read_text(encoding="utf-8")
OFF_ROLL = '(s.status ?? "").toLowerCase() !== "inactive"'


def test_add_student_attendance_lists_only_pupils_on_the_roll() -> None:
    body = ADD[ADD.index("const students = useMemo("):ADD.index("const roster = useMemo(")]
    assert OFF_ROLL in body


def test_the_dashboard_counts_and_registers_only_pupils_on_the_roll() -> None:
    assert DASH.count(OFF_ROLL) == 2
    assert "rosterQ.data?.meta.total" not in DASH
