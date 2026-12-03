"""PP-019: Portfolio and Bus Tracker show the child the top bar is showing.

Each kept its own selection, defaulting to the first child, under a header naming
another. There is no JS test runner in this frontend, so this reads the source as
TCH-116's do; the browser walk in the PR covers what the pages show.
"""

from __future__ import annotations

import pathlib

import pytest

APP = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app" / "(parent)" / "parent" / "(app)"


@pytest.mark.parametrize("page", ["portfolio", "bus-tracker"])
def test_pp_019_page_uses_the_top_bars_child(page):
    src = (APP / page / "page.tsx").read_text(encoding="utf-8")
    assert 'const active = activeChild?.id ?? "";' in src
    assert "setChildId" not in src
