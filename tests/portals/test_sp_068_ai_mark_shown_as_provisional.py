"""SP-068: an AI mark nobody has reviewed reads as provisional to the student.

`ai_grading.py` also writes the AI's score into `grade`, so the student's page
took it for a teacher's mark: a green "Marked", the same block a teacher's mark gets.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "assignments" / "page.tsx"


def test_an_unreviewed_ai_mark_is_not_treated_as_a_teachers() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'const provisional = sub.status !== "reviewed" && sub.ai_status === "graded" && sub.ai_marks != null;' in source
    assert "if (teacherGrade && !provisional) {" in source


def test_the_provisional_wording_is_still_there() -> None:
    assert "Marked automatically — your teacher may still change it" in PAGE.read_text(encoding="utf-8")
