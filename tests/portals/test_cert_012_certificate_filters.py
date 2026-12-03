"""CERT-012: Clear Filters says it did, and the count reads as the case words it.

Every other principal page toasts "Filters cleared"; this one reset silently.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "certificates" / "page.tsx"


def test_clearing_filters_toasts() -> None:
    assert 'setQuery(""); notify("Filters cleared"); };' in PAGE.read_text(encoding="utf-8")


def test_the_count_reads_showing_x_of_y() -> None:
    assert "Showing {filtered.length} of {listQ.data?.meta.total ?? rows.length} certificates</p>" in PAGE.read_text(encoding="utf-8")
