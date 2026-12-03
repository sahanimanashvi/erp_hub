"""SAI-004: a refused question gets the red message the case states, word for word."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "tutor" / "page.tsx"


def test_the_refusal_says_try_again() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "The tutor couldn&apos;t answer just then. Try again." in source
    assert "Try asking again" not in source
