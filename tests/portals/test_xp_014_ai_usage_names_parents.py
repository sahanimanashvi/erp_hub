"""XP-014: the principal's AI usage names a parent, not "Former member"."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "ai-tutor" / "page.tsx"


def test_parents_are_on_the_roster_the_names_come_from() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "api.guardians()" in source
    assert 'who: "Parent"' in source


def test_the_parent_assistant_has_a_readable_name() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert '"assistant:parent": "Parent assistant"' in source
