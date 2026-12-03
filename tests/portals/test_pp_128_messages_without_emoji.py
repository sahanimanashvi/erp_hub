"""PP-128: the parent's and student's Messages pages carry no emoji.

The subtitle read "New messages ring the 🔔 bell." and an empty thread "Say hello 👋";
the portals use their SVG icons, never emoji (repo rule). Same page on both portals.
"""

from __future__ import annotations

import pathlib
import re

import pytest

APP = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app"
EMOJI = re.compile("[\U0001F300-\U0001FAFF☀-➿]")


@pytest.mark.parametrize("page", [APP / "(parent)" / "parent" / "(app)" / "messages" / "page.tsx",
                                  APP / "(student)" / "student" / "(app)" / "messages" / "page.tsx",
                                  # The screen they share (Teacher TEST 2 BUG-021).
                                  APP.parent / "components" / "messages" / "Messages.tsx"])
def test_pp_128_no_emoji_on_the_messages_page(page):
    assert not EMOJI.findall(page.read_text())
