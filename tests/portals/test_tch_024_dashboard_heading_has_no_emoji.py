"""TCH-024: the teacher dashboard's heading is plain text, with no emoji beside it."""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)" / "dashboard" / "page.tsx"

# Pictographs, dingbats and symbols: the UI uses the SVG icons, never these.
EMOJI = re.compile("[☀-➿\U0001f300-\U0001faff]")


def test_the_heading_sets_no_accent() -> None:
    heading = PAGE.read_text(encoding="utf-8").split("<DashHeading", 1)[1].split("/>", 1)[0]
    assert "accent=" not in heading


def test_the_page_has_no_emoji() -> None:
    assert not EMOJI.findall(PAGE.read_text(encoding="utf-8"))
