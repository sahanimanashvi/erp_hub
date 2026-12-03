"""Principal TEST 2 BUG-044: the datesheet offered the same subject twice, and more papers than subjects.

Each paper's subject picker now leaves out the subjects other rows took, Add
paper stops once every subject of the class has a paper, and Save says why
before the round trip. The API refuses the same
(backend/erp-service/tests/test_sheet_r5_044_datesheet_class_subjects.py).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "exam-management" / "manage-schedule" / "page.tsx").read_text(encoding="utf-8")


def test_sheet_r5_044_a_taken_subject_is_not_offered_again() -> None:
    assert "sub.id === r.subject_id || !takenElsewhere(i).has(subjectKey(sub.name))" in PAGE


def test_sheet_r5_044_add_paper_stops_at_the_class_subject_count() -> None:
    assert "const full = list.length >= subjects.length;" in PAGE
    assert "disabled={full || subjectsQ.isLoading}" in PAGE
    assert "if (full) return;" in PAGE


def test_save_checks_duplicates_count_and_class() -> None:
    validate = PAGE[PAGE.index("function validate()"):PAGE.index("function save()")]
    assert "is on the datesheet twice" in validate
    assert "is not a subject of this class" in validate
    assert "so the datesheet can't carry" in validate
