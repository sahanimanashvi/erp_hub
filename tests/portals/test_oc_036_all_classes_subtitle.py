"""OC-036: All Scheduled Online Classes says what it lists, under its heading."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "online-class" / "all" / "page.tsx"


def test_the_subtitle_is_on_the_page() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'title="All Scheduled Online Classes"' in source
    assert 'subtitle="Every online class in the school - running now, still to come, and already held."' in source
