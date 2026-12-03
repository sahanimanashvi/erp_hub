"""SP-046: Notification Preferences words its subtitle without an emoji."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(student)" / "student" / "(app)" / "profile" / "page.tsx"


def test_the_subtitle_has_no_bell_emoji() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "Choose what the bell tells you about." in source
    assert "\U0001F514" not in source
