"""PAI-001: /parent/ai-tutor lands on the dashboard with the assistant open.

The page cancelled its own timer on unmount, and the redirect unmounts it, so on a
built site the chat never opened. There is no JS test runner in this frontend, so this
reads the source as TCH-116's do; the re-test on the built site covers the behaviour.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(parent)" / "parent" / "(app)" / "ai-tutor" / "page.tsx"
).read_text(encoding="utf-8")


def test_pai_001_the_open_timer_outlives_the_redirect():
    assert "setTimeout(openAssistant, 300);" in PAGE
    assert "clearTimeout" not in PAGE
