"""XP-054: the parent's Live Classes follows the child the top bar is viewing.

A parent of S1 (5-A) and S3 (6-A) saw 5-A's class with either child selected.
The server answers for every section the parent's children are in, so the page
has to narrow it to the active child.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(parent)" / "parent" / "(app)" / "live-classes" / "page.tsx"
)


def test_the_list_is_narrowed_to_the_active_child() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "useChildren()" in source
    assert "r.section_id === activeChild.section_id" in source
    assert "[q.data, now, activeChild]" in source
