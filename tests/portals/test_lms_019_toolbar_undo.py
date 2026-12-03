"""LMS-019: the description toolbar's Undo takes back a list it just made.

Undo asked the browser, whose own history cannot see a value written from code.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "homework" / "create" / "page.tsx"
STUDENT_PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "assignments" / "page.tsx"


def test_undo_and_redo_use_the_pages_own_history() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'execCommand("undo")' not in source
    assert 'label: "Undo", run: () => moveStep(undoSteps, redoSteps)' in source
    assert 'label: "Redo", run: () => moveStep(redoSteps, undoSteps)' in source


def test_every_toolbar_mark_is_remembered_first() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "if (!el) return;\n    rememberStep();" in source
    assert 'label: "Horizontal rule", run: () => { rememberStep();' in source


def test_the_students_card_keeps_the_descriptions_line_breaks() -> None:
    source = STUDENT_PAGE.read_text(encoding="utf-8")
    assert '"mt-1.5 line-clamp-4 whitespace-pre-line text-sm' in source
