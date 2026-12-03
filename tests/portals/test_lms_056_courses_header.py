"""LMS-056: Homework & Assignments says what it is for, and its buttons sit clear of the cards.

The subtitle was missing, a "Focused on the Class 10 flow" note showed for every
class, and at laptop widths the action buttons were drawn over the KPI cards.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "courses" / "page.tsx"


def test_the_subtitle_names_the_class_section_and_session() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "Manage homework, assignments, submissions, and deadlines for {activeClass.name}" in source
    assert "` - Section ${selSection.name}`" in source
    assert "` · ${sessionName}`" in source


def test_the_class_10_note_is_gone() -> None:
    assert "flow. Create homework or assignments" not in PAGE.read_text(encoding="utf-8")


def test_the_actions_are_not_passed_beside_the_cards() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert '<StatsBar className="mb-6">' in source
    assert source.index('router.push(createTaskHref("homework"))') < source.index('<StatsBar className="mb-6">')
