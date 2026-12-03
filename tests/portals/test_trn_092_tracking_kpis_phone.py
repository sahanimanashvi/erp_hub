"""TRN-092: on a phone the Tracking tiles take their own row, so their labels can be read."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "tracking" / "page.tsx"


def test_the_tiles_get_the_full_row_below_sm() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'className="max-sm:[&>div:first-child]:basis-full"' in source
