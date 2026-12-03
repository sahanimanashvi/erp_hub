"""LMS-060: changing Class in Create Homework goes back to that class's first section.

Section options are plain names, so "B" survived a move to another class that also
had a "B", and the task could land on a section nobody chose. The subtitle named the
page's filter whatever the dialog said.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEBSITE = ERP / "frontend" / "website"
PAGE = WEBSITE / "app" / "(principal)" / "app" / "(app)" / "courses" / "page.tsx"


CREATE = WEBSITE / "app" / "(principal)" / "app" / "(app)" / "homework" / "create" / "page.tsx"


def test_the_section_field_resets_when_the_class_changes() -> None:
    # Courses' Create Homework opens the Create Homework form now (round 9,
    # BUG-22); its Class picker clears the section (and subject) it held.
    source = CREATE.read_text(encoding="utf-8")
    assert 'onChange={(v) => { setKlass(v); setSection(""); setSubject(""); }}' in source


def test_the_form_opens_on_the_class_and_section_the_page_shows() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "class: classId, section: sectionId" in source
    create = CREATE.read_text(encoding="utf-8")
    assert "useState(initialClass)" in create and "useState(initialSection)" in create
