"""ADM-138: the Visitors page says what it is for, under its title."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "visitors" / "page.tsx"


def test_the_subtitle_is_passed_to_the_page_header() -> None:
    assert 'subtitle="Front-desk visitor log — check-in / check-out."' in PAGE.read_text(encoding="utf-8")
