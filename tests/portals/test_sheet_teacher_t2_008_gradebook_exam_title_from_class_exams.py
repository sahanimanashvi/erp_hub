"""Teacher bug sheet, TEST 2, BUG-008: "the Gradebook exam title is free text".

The title is now a dropdown of the exams the school set for the class
(`api.formalExams({ section_id })`, the section's own and its whole class's).
A gradebook sheet is an lms exam with a free-text title, so "Other" stays for a
class test the office never scheduled; a saved title that is not one of the
class's exams opens under Other, so it is never lost.
"""

from __future__ import annotations

import pathlib

PAGE = (pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app"
        / "(staff)" / "staff" / "(app)" / "gradebook" / "page.tsx")


def _src() -> str:
    return PAGE.read_text(encoding="utf-8")


def test_the_titles_come_from_the_classs_exams() -> None:
    src = _src()
    assert "api.formalExams({ section_id: sectionId })" in src
    assert 'queryKey: ["formal-exams", "section", sectionId]' in src


def test_the_title_is_a_select_with_an_other_option() -> None:
    src = _src()
    title = src.split('>Exam title</label>', 1)[1].split('>Subject</label>', 1)[0]
    assert "<select value={titleChoice}" in title
    assert "{classExams.map((e) => (" in title
    assert "<option value={OTHER_TITLE}>Other (class test)…</option>" in title


def test_a_saved_title_outside_the_list_opens_as_other() -> None:
    src = _src()
    assert "customTitle || (title && !titleIsExam) ? OTHER_TITLE : title" in src


def test_picking_an_exam_sets_its_type() -> None:
    src = _src()
    assert "TYPE_OF_KIND[kind]" in src
    assert 'unit_test: "unit"' in src
