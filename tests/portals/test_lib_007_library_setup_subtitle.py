"""LIB-007: Library Setup says what it is for, naming the school, under its heading."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "setup" / "library" / "page.tsx"


def test_the_subtitle_is_on_the_page() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'subtitle={`Configure catalogue and circulation rules for ${active.name || "your school"}.`}' in source
