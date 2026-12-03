"""HOS-056: Mess 'Save menu' is disabled until something changes.

A meal cleared and saved stays a hostel_menu row with empty items. "Changed"
compared the number of saved rows with the number of filled cells, so once one
meal had been cleared the button loaded enabled with nothing changed.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "hostel" / "mess" / "page.tsx"


def test_dirty_compares_each_cell_not_row_counts() -> None:
    source = PAGE.read_text(encoding="utf-8")
    line = next(ln for ln in source.splitlines() if "const dirty =" in ln)
    assert ".length" not in line
    assert 'DAYS.some((_, w) => MEALS.some((m) => (grid[key(w, m)] ?? "").trim() !== (saved[key(w, m)] ?? "").trim()))' in line
