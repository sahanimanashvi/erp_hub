"""INV-082: the Add Order dialog reads "New Store Order", not "New New Store Order".

RecordsModule puts "New" or "Edit" before the page's title, and this page's title
already starts with "New".
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
MODULE = ERP / "frontend" / "website" / "portals" / "principal" / "components" / "RecordsModule.tsx"


def test_the_dialog_heading_does_not_double_new() -> None:
    assert 'title.replace(/^New /, "").replace(/s$/, "")' in MODULE.read_text(encoding="utf-8")
