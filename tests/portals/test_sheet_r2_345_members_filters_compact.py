"""Principal BUG-345 (re-test): Members & Access, the filter bar.

The filters still took a row each: they carried the text-box class, whose
w-full beat the w-auto added beside it (and py-2.5 / text-sm beat py-1.5 /
text-xs), so each select stretched across the card. They are compact dropdown
buttons now, each as wide as its label, on one line with the search and Clear.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "members" / "page.tsx").read_text(encoding="utf-8")
BAR = PAGE[PAGE.index("{/* Filter bar"):PAGE.index("{selectedCount > 0 && (")]
BUTTON = PAGE[PAGE.index("function FilterButton("):PAGE.index("/** Compact page-number list")]


def test_the_filters_are_compact_buttons() -> None:
    for label in ("Role", "Status", "Department", "Designation"):
        assert f'<FilterButton label="{label}"' in BAR
    assert "<select" not in BAR, "no bare select left in the bar"
    assert "${inp}" not in BAR, "the full-width text-box class is not used in the bar"


def test_a_button_is_as_wide_as_its_label() -> None:
    assert "inline-flex h-9 shrink-0" in BUTTON and "w-full" not in BUTTON.split("<select")[0]
    assert "max-w-[8rem] truncate" in BUTTON
    # The native list still opens from the button, invisible over it.
    assert "absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0" in BUTTON
    assert "{on ? `${label}: ${value}` : label}" in BUTTON


def test_the_search_takes_what_is_left_and_clear_counts_the_filters() -> None:
    assert 'className="relative min-w-[6rem] flex-1"' in BAR
    assert "Clear{activeFilters ? ` (${activeFilters})` : \"\"}" in BAR
    assert "disabled={!activeFilters}" in BAR
