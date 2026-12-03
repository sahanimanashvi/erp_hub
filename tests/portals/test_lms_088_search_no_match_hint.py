"""LMS-088: a search that matches nothing says to try a different search.

The hint spoke of filters even when none was set.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
MODULE = ERP / "frontend" / "website" / "portals" / "principal" / "components" / "RecordsModule.tsx"


def test_a_search_alone_gets_its_own_hint() -> None:
    source = MODULE.read_text(encoding="utf-8")
    assert 'searchOnly ? "Try a different search." : "Try other filters, or clear them."' in source


def test_any_filter_keeps_the_filter_hint() -> None:
    source = MODULE.read_text(encoding="utf-8")
    assert "const searchOnly = !!q.trim() && !from && !to && !Object.values(facet).some(Boolean);" in source
