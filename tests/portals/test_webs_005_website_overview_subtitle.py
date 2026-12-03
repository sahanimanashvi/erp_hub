"""WEBS-005: the Website overview says what the screen is for.

Everything on Website > Overview matched the case - the "You don't have a website
yet" card, the plain-text address, the disabled Publish with its hint - except
the line under the title, "Your school's public website - answer the questions,
look it over, publish.", which was not on the page.

Same regression as ADM-142 (#193) and the Audit Log (#143): when the principal
portal's PageHeader lost its `subtitle`, every caller dropped the prop. PageHeader
renders it again; this passes it on the Website overview.
"""

from __future__ import annotations

import pathlib

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
OVERVIEW = WEBSITE / "app" / "(principal)" / "app" / "(app)" / "website" / "page.tsx"
UI = WEBSITE / "portals" / "principal" / "components" / "ui.tsx"


def test_the_overview_passes_the_subtitle_the_case_reads() -> None:
    source = OVERVIEW.read_text(encoding="utf-8")
    assert 'title="Publish"' in source
    assert "subtitle=\"Your school's public website — answer the questions, look it over, publish.\"" in source


def test_page_header_still_renders_a_subtitle_it_is_given() -> None:
    """Without this the prop is accepted and silently dropped."""
    source = UI.read_text(encoding="utf-8")
    assert "{subtitle && <p" in source
