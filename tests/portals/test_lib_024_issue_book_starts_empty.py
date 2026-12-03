"""LIB-024: Issue Book opens with no book and no student chosen.

The form used to start on the first catalogue title and the first student on
the roll, so "Book is required." / "Student is required." could never show and
an immediate submit lent the wrong book to the wrong student.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
FORM = WEB / "portals" / "principal" / "components" / "actions.tsx"
LIBRARY = WEB / "app" / "(principal)" / "app" / "(app)" / "library" / "page.tsx"


def test_a_select_with_a_placeholder_starts_blank() -> None:
    source = FORM.read_text(encoding="utf-8")
    assert 'f.type === "select" && !f.placeholder ? optionsOf(f, init)[0]' in source
    assert '<option value="" disabled>{f.placeholder}</option>' in source


def test_issue_book_book_and_student_have_placeholders() -> None:
    source = LIBRARY.read_text(encoding="utf-8")
    issue = source[source.index('title="Issue Book"'):source.index('modal === "book"')]
    assert re.search(r'name: "title", label: "Book", type: "select", required: true,[^}]*placeholder:', issue)
    assert re.search(r'name: "member", label: "Student", type: "select", required: true,[^}]*placeholder:', issue)
