"""WEBS-020: the template gallery says what switching a template does.

Everything on Website > Templates matched the case - six cards, live previews of
the school's own content, "Best for ...", "Current template" greyed on the active
one - except the line under the title, "Each preview below is your own content.
Switching template never changes your content - only how it looks.", which was
not on the page.

Same regression as WEBS-005: when the principal portal's PageHeader lost its
`subtitle`, every caller dropped the prop. PageHeader renders it again; this
passes it on the Templates page.
"""

from __future__ import annotations

import pathlib

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
TEMPLATES = WEBSITE / "app" / "(principal)" / "app" / "(app)" / "website" / "templates" / "page.tsx"
UI = WEBSITE / "portals" / "principal" / "components" / "ui.tsx"


def test_the_templates_page_passes_the_subtitle_the_case_reads() -> None:
    source = TEMPLATES.read_text(encoding="utf-8")
    assert 'title="Choose a template"' in source
    assert (
        'subtitle="Each preview below is your own content. Switching template never changes your content'
        " — only how it looks.\"" in source
    )


def test_page_header_still_renders_a_subtitle_it_is_given() -> None:
    """Without this the prop is accepted and silently dropped."""
    source = UI.read_text(encoding="utf-8")
    assert "{subtitle && <p" in source
