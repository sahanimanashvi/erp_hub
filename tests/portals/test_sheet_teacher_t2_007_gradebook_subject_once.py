"""Teacher bug sheet, TEST 2, BUG-007: "the Gradebook subject dropdown shows
General Knowledge and Science twice".

The dropdown merged the school-wide subjects (no class) with the class's own and
never deduplicated, so a school with a school-wide "Science" and a class-level
"Science" listed both. Now each name appears once, compared case-insensitively;
the class's own row wins (its id is what the class's timetable and datesheets
use), unless a reopened sheet was saved under the other id.

There is no JS test runner in this frontend, so these read the source.
"""

from __future__ import annotations

import pathlib

PAGE = (pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app"
        / "(staff)" / "staff" / "(app)" / "gradebook" / "page.tsx")


def _subjects_block() -> str:
    src = PAGE.read_text(encoding="utf-8")
    return src.split("const subjects = useMemo(", 1)[1].split("}, [subjQ.data", 1)[0]


def test_subjects_are_keyed_by_case_insensitive_name() -> None:
    block = _subjects_block()
    assert "s.name.trim().toLowerCase()" in block
    assert "byName" in block


def test_the_class_specific_row_beats_the_school_wide_one() -> None:
    block = _subjects_block()
    assert "s.class_id === classId ? 1 : 0" in block
    assert "rank(s) > rank(kept)" in block


def test_a_reopened_sheets_subject_stays_offered() -> None:
    block = _subjects_block()
    assert "s.id === subjectId ? 2" in block
    src = PAGE.read_text(encoding="utf-8")
    assert "}, [subjQ.data, classId, subjectId]);" in src
