"""Employee -> Designation: one button ticks every module.

Giving an employee everything meant ticking some twenty modules one by one. The
privileges list now has Select all (and Clear all once everything is ticked),
for a single teacher and for a designation alike, since both use the one list.
Members & Access stays locked: the button leaves it as it is.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
DESIG = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "staff" / "designation" / "page.tsx"


def test_the_privileges_list_has_select_all() -> None:
    src = DESIG.read_text(encoding="utf-8")
    tree = src[src.index("function PrivilegeTree"):src.index("export default function")]
    assert 'data-testid="privileges-select-all"' in tree
    assert '"Select all"' in tree and '"Clear all"' in tree
    # Both the teacher override and the designation form draw this one list.
    assert src.count("<PrivilegeTree ") == 2


def test_select_all_ticks_the_pages_this_school_has() -> None:
    # The tree offers no locked rows any more (the principal-only pages are not
    # in it), so Select all ticks every page shown: those the school's plan has.
    src = DESIG.read_text(encoding="utf-8")
    tree = src[src.index("function PrivilegeTree"):src.index("export default function")]
    assert "visibleIds.forEach((i) => (allSelected ? n.delete(i) : n.add(i)))" in tree
