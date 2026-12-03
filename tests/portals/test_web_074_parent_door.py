"""WEB-074: the demo hub's Parent app door opens something that exists.

It pointed at parent-ai.skolarbot.com, which has no DNS. There is no JS test runner
in this frontend, so this reads the source as STU-040's does.
"""

from __future__ import annotations

import pathlib

DEMOS = (
    pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "lib" / "product-demos.ts"
).read_text()


def test_web_074_the_door_is_the_parent_portal():
    assert 'portals.find((p) => p.slug === "parent")' in DEMOS
    assert 'path: "/login?auto=1"' in DEMOS


def test_web_074_the_dead_address_is_gone():
    assert "NEXT_PUBLIC_EDUAI_PARENT_URL" not in DEMOS
    assert "AI.parent" not in DEMOS


def test_web_074_the_caption_promises_only_what_the_portal_has():
    assert "weak areas" not in DEMOS
