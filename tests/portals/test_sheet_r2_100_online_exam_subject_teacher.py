"""Principal BUG-100 (re-test): picking a subject in Schedule Exam / Quiz sets
the section's subject teacher, still editable.

The earlier fix matched the picked name to the FIRST subject row of that name
(a class's own and a school-wide "Mathematics" are two rows) and read only the
teaching assignments, so a school whose subject teachers live in the timetable,
or on the second row, got a blank teacher. The form also pre-chose the first
subject and guessed its teacher before the assignments had loaded."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "online-exams" / "page.tsx").read_text(encoding="utf-8")
TEACHER_OF = PAGE[PAGE.index("const teacherOf = "):PAGE.index("const subjectChoices")]


def test_every_subject_row_of_the_name_is_matched() -> None:
    assert 'classSubjects.filter((s) => s.name === subjectLabel).map((s) => s.id)' in TEACHER_OF
    assert "ids.has(a.subject_id)" in TEACHER_OF
    assert 'mine.find((x) => x.role === "primary") ?? mine[0]' in TEACHER_OF


def test_the_timetable_is_the_fallback() -> None:
    assert "queryFn: () => api.timetable(sectionId)" in PAGE
    assert "slotsQ.data?.items" in TEACHER_OF and "sl.teacher_id" in TEACHER_OF


def test_the_subject_is_picked_then_the_teacher_fills_and_stays_editable() -> None:
    fields = PAGE[PAGE.index("const scheduleFields = ["):]
    fields = fields[:fields.index("];")]
    assert 'options: subjectChoices, placeholder: "Choose a subject"' in fields
    teacher = fields[fields.index('name: "teacher"'):]
    teacher = teacher[:teacher.index("\n")]
    assert 'fillFrom: { field: "subject", value: (v: Record<string, string>) => teacherOf(v.subject) ?? "" }' in teacher
    # Still a plain select of every teacher: the fill is a default, not a lock.
    assert "options: staff.map(staffLabel)" in teacher


def test_the_saved_subject_is_the_assigned_row() -> None:
    assert PAGE.count("const subject = subjectByName(v.subject);") == 2
