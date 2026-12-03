"""TCH-116: the parent's Assessment shows the child the top bar is showing.

The page kept its own selection, defaulting to the first child, under a header
naming another. Its row of child buttons used first_name alone, which reads the
same for two siblings whose whole name the school typed into one box.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(parent)" / "parent" / "(app)" / "assessment" / "page.tsx"


def test_the_page_reads_the_child_from_the_top_bar() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "const { activeChild } = useChildren();" in source
    assert 'const active = activeChild?.id ?? "";' in source


def test_the_page_keeps_no_selection_of_its_own() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "children[0]" not in source
    assert "setChildId" not in source
    assert "c.first_name" not in source
