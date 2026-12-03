"""SP-109: the live class header reads "Live · <title>" with a drawn dot, not an emoji."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
FRAME = ERP / "frontend" / "website" / "portals" / "student" / "components" / "LiveClass.tsx"


def test_the_header_has_no_emoji() -> None:
    source = FRAME.read_text(encoding="utf-8")
    assert "\U0001F534" not in source
    assert "Live · {title}" in source
