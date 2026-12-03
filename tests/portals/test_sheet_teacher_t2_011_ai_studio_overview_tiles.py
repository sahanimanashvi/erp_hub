"""Teacher bug sheet, TEST 2, BUG-011/012/013: the AI Studio Overview.

BUG-011 (TEST 2, second pass): the Overview was a page of buttons to the tools
the menu already lists, so it is gone from the menu and /ai opens the first
tool (test_sheet_r12_enquiry_ai.py). What BUG-012 and BUG-013 asked of its tiles
now holds for the AI Studio menu group: My Notes is not an AI tool and keeps its
own entry outside the group, and the AI Lab is in the group.
"""

from __future__ import annotations

import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
NAV = WEB / "portals" / "staff" / "lib" / "nav.ts"


def _ai_studio_group() -> str:
    src = NAV.read_text(encoding="utf-8")
    return src.split('label: "AI Studio"', 1)[1].split("header: true", 2)[1]


def test_my_notes_is_not_in_ai_studio() -> None:
    assert '"/notes"' not in _ai_studio_group()
    assert '{ href: "/notes", label: "My Notes"' in NAV.read_text(encoding="utf-8")


def test_the_ai_lab_is_in_ai_studio() -> None:
    assert '{ href: "/ai/lab", label: "AI Lab", icon: FlaskConical, child: true, ai: "any" }' in _ai_studio_group()
