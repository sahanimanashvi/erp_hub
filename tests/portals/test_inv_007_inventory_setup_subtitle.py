"""INV-007: Inventory Setup says what the three tabs are for.

Everything else on the page was right - the Categories / Units / Suppliers KPIs
with their "Manage ..." links, the three tabs, Quick Add Category, Setup Notes -
but the line the case reads under the heading, "Item categories, units, and
suppliers for QA Test School.", was nowhere on the page: the H1 was followed
straight by the KPI row.

Same regression as ADM-008 (#52) and ADM-142 (#73): PageHeader renders a
`subtitle` when it is given one, and this page only ever passed `title`. The
sibling Setup screen (setup/admission) names the active school in its own
subtitle, so this one does it the same way.

`active.name` is the empty string when no school is active, not null, so the
fallback is `||` rather than `??` - with `??` a reader with no active school
would get "... suppliers for ." instead of "... for your school.".
"""

from __future__ import annotations

import pathlib

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
SETUP_INVENTORY = (
    WEBSITE / "app" / "(principal)" / "app" / "(app)" / "setup" / "inventory" / "page.tsx"
)
UI = WEBSITE / "portals" / "principal" / "components" / "ui.tsx"


def test_the_page_passes_the_subtitle_the_case_reads() -> None:
    source = SETUP_INVENTORY.read_text()
    assert "Item categories, units, and suppliers for ${active.name" in source, (
        "Inventory Setup no longer passes PageHeader a subtitle, so the line "
        "the case reads under the heading is missing again"
    )


def test_the_subtitle_names_the_school_and_falls_back_to_a_sentence() -> None:
    """An empty active school must not render a subtitle ending in "for ."."""
    source = SETUP_INVENTORY.read_text()
    assert '${active.name || "your school"}.' in source, (
        "the subtitle has to fall back with || - active.name is \"\" when no "
        "school is active, which ?? would let through"
    )


def test_the_title_is_still_what_the_case_reads() -> None:
    assert 'title="Inventory Setup"' in SETUP_INVENTORY.read_text()


def test_page_header_still_renders_a_subtitle_it_is_given() -> None:
    """Without this the prop is accepted and silently dropped (the #52 fix)."""
    source = UI.read_text()
    assert "subtitle?: string;" in source
    assert '{subtitle && <p className="mb-4 text-sm text-slate-500">{subtitle}</p>}' in source
