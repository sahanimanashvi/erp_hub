"""HR-007: the Designation page explains what its two toggles do.

Everything else on the page was right - the heading, both toggles, the nine
default designations with their caption and the Name / Type / Modules granted /
Actions columns - but the sentence the case reads, "Control which modules each
employee sees. Set defaults per role, or override a specific teacher.", was on
the page in neither mode, so a principal opening it was told nothing about what
choosing a teacher rather than a role means.

The page named itself with a bare `PageTitle`, which renders nothing where it
sits - it hands the heading to the top bar (see shell/PageTitle.tsx) - and so
had nowhere for a description to come from. `PageHeader` is the component that
renders both, and is what the rest of the portal uses; the same fix as ADM-008
(#52) and ADM-142 (#73).
"""

from __future__ import annotations

import pathlib

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
DESIGNATION = (
    WEBSITE / "app" / "(principal)" / "app" / "(app)" / "staff" / "designation" / "page.tsx"
)
UI = WEBSITE / "portals" / "principal" / "components" / "ui.tsx"

SENTENCE = (
    "Control which modules each employee sees. Set defaults per role, "
    "or override a specific teacher."
)


def test_the_page_carries_the_sentence_the_case_reads() -> None:
    assert SENTENCE in DESIGNATION.read_text(), (
        "the Designation page no longer explains what the two toggles do"
    )


def test_the_sentence_is_rendered_and_not_merely_present() -> None:
    """A bare PageTitle renders nothing in-page, which is how the line went missing."""
    source = DESIGNATION.read_text()
    assert f'<PageHeader title="Designations & Access" subtitle="{SENTENCE}" />' in source, (
        "the heading has to come from PageHeader, which renders the subtitle; "
        "PageTitle alone only names the top bar and drops the description"
    )
    assert "<PageTitle>" not in source, (
        "PageTitle is back in the page body, where it renders nothing"
    )


def test_both_toggles_are_still_what_the_case_reads() -> None:
    source = DESIGNATION.read_text()
    assert "A specific teacher" in source
    assert "A designation (role)" in source


def test_page_header_still_renders_a_subtitle_it_is_given() -> None:
    """Without this the prop is accepted and silently dropped (the #52 fix)."""
    source = UI.read_text()
    assert "subtitle?: string;" in source
    assert '{subtitle && <p className="mb-4 text-sm text-slate-500">{subtitle}</p>}' in source
