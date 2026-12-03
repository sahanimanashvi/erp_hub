"""Round 7 of the developer bug sheet (25 Nov), principal rows fixed in this pass.

TEST 2 BUG-026: "delete the school overview dashboard and generate button". The
Generate button went in round 6; the tester's note says the overview was still
there. Reports no longer offers the Overview Dashboard and opens on Academic
Reports; /analytics/overview still opens it, so no page is deleted.

TEST 2 BUG-046: "the category built by us is not showing". Add Book already
offered the school's categories; the catalogue's Category filter read only the
books' own categories, so a category just made was missing there.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
SIDEBAR = (WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx").read_text(encoding="utf-8")
ANALYTICS = (WEB / "app" / "(principal)" / "app" / "(app)" / "analytics" / "[[...category]]" / "page.tsx").read_text(encoding="utf-8")
LIBRARY = (WEB / "app" / "(principal)" / "app" / "(app)" / "library" / "page.tsx").read_text(encoding="utf-8")


def test_bug026_reports_menu_does_not_offer_the_overview_dashboard() -> None:
    assert 'const menuReportCategories = reportCategories.filter((c) => c.key !== "overview");' in SIDEBAR
    built = SIDEBAR[SIDEBAR.index("const builtReportCategories"):SIDEBAR.index("// Drop children the user can't see")]
    assert "menuReportCategories.filter(" in built and ": menuReportCategories;" in built
    assert "reportCategories.filter((c) => reportCatalog" not in built
    # "/analytics" with no category marks Academic Reports as the open one.
    assert 'activeHref={pathname === "/analytics" ? "/analytics/academic" : pathname}' in SIDEBAR
    assert '(cat.key === "academic" && pathname === "/analytics")' in SIDEBAR


def test_bug026_reports_opens_on_academic_and_the_overview_address_still_works() -> None:
    assert '|| "academic";' in ANALYTICS
    assert '|| "overview";' not in ANALYTICS
    # the overview category is still in the list, so /analytics/overview resolves
    assert '{ key: "overview", label: "Overview Dashboard" },' in SIDEBAR


def test_bug046_the_catalogue_filter_offers_the_schools_own_categories() -> None:
    assert "schoolCategories={categoryOptions}" in LIBRARY
    cat = LIBRARY[LIBRARY.index("function BookCatalogue("):]
    assert "schoolCategories?: string[];" in cat
    block = cat[cat.index("const categoryOptions = (() => {"):cat.index("const authorOptions")]
    assert "schoolCategories.filter((c) => !have.has(c))" in block
    assert "label: `${c} (0)`" in block
