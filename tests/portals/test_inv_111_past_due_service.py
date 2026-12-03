"""INV-111: a Scheduled service whose date has passed reads Overdue on the list.

It used to look like any other row, with no count of how many were late.
"""

from __future__ import annotations

import pathlib

APP = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
PAGE = APP / "app" / "(principal)" / "app" / "(app)" / "scheduled-services" / "page.tsx"
MODULE = APP / "portals" / "principal" / "components" / "RecordsModule.tsx"


def test_the_list_flags_a_past_due_service() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'data.status === "Scheduled"' in source
    assert "String(data.next_date) < today" in source
    assert 'label: "Overdue"' in source


def test_a_page_can_show_a_cell_differently_from_what_is_stored() -> None:
    assert "cell?.(r, c) ?? fmt(r.data[c])" in MODULE.read_text(encoding="utf-8")
