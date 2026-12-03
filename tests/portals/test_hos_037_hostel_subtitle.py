"""HOS-037: the Hostel page says what it is for under its heading."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "hostel" / "page.tsx"


def test_the_subtitle_is_on_the_page() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'subtitle="Manage hostel blocks, rooms and occupancy."' in source
