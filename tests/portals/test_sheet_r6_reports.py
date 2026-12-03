"""Principal Reports, bug sheet round 6 (re-tested Fail rows), the portal half.

BUG-009 (old numbering) the report tabs are confusing and seem unnecessary: the
  sidebar's Reports list and each category's tiles name only reports that are
  built. Transport, Hostel, Certificate and Custom Reports held nothing but
  "not built yet" tiles (the server half, analytics-service/tests/
  test_sheet_r6_reports.py, pins which categories those are).

TEST 2 BUG-026 / 027 / 030 / 031 / 034 were re-tested on the build before PR
#1085 (its deploy had not run): their notes describe that build ("not an email"
is its wording, it had no scroll on Apply, and the Overview's lone tile). The
fixes on main are pinned by test_sheet_r3_reports.py; this file adds the checks
the tester's notes ask for on top.

There is no JS test runner in this frontend, so these read the source.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
UI = (ERP / "packages" / "shared-ui" / "src" / "reports.tsx").read_text(encoding="utf-8")
PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "analytics" / "[[...category]]" / "page.tsx").read_text(encoding="utf-8")
SIDEBAR = (WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx").read_text(encoding="utf-8")


def _between(text: str, start: str, end: str) -> str:
    i = text.index(start)
    return text[i:text.index(end, i)]


def test_bug009_the_sidebar_lists_only_categories_with_a_built_report() -> None:
    built = _between(SIDEBAR, "const builtReportCategories =", ";\n")
    assert "k.reports.some((r) => r.live)" in built
    # the same catalog query (and cache) as the Reports page
    assert 'queryKey: ["reports", "catalog"], queryFn: () => api.reportsCatalog()' in SIDEBAR
    # the menu, the collapsed rail and the menu search all use it
    assert SIDEBAR.count("builtReportCategories.map(") == 3
    assert not re.search(r"\breportCategories\.map\(", SIDEBAR)


def test_bug009_a_category_shows_tiles_for_built_reports_only() -> None:
    assert "const builtReports = useMemo(() => (activeCategory?.reports ?? []).filter((r) => r.live), [activeCategory]);" in PAGE
    grid = _between(PAGE, "{builtReports.length > 1 && (", ")}")
    assert "reports={builtReports}" in grid
    # an address kept for a category with nothing built says so, not "the other reports are ready"
    assert "are not built yet, so there is nothing to show here." in PAGE


def test_bug026_the_overview_has_no_tile_and_no_generate() -> None:
    # One built report: no tile; no filters (server half): no panel, so no Generate.
    assert "{builtReports.length > 1 && (" in PAGE
    panel = _between(UI, "export function ReportFilterPanel(", "function FilterField(")
    assert "if (filters.length === 0) return null;" in panel[panel.index("if (applyMode)"):]


def test_bug027_apply_scrolls_to_the_report_before_it_loads_and_then_says_so() -> None:
    apply = _between(PAGE, "async function applySaved(", "if (!canView)")
    # the scroll is asked for at once (the "blink" the tester saw is the report reloading) ...
    assert apply.index("scrollIntoView") < apply.index("await shown")
    # ... to the block that holds the filters and the report, under the sticky top bar
    assert '<div ref={reportRef} className="scroll-mt-24 space-y-6">' in PAGE
    block = PAGE[PAGE.index("<div ref={reportRef}"):]
    assert block.index("<ReportFilterPanel") < block.index("<ReportCharts")
    assert "notify(`Report applied: ${t.name}`)" in apply


def test_bug030_no_at_says_the_at_is_needed_not_just_not_an_address() -> None:
    check = _between(UI, "export function emailProblem(", "export function ScheduleReportModal(")
    assert 'has no @. An e-mail address needs an @' in check
    assert "Not an e-mail address" not in UI


def test_bug034_no_report_tab_has_a_generate_button() -> None:
    assert "<ReportFilterPanel" in PAGE and "applyMode" in _between(PAGE, "<ReportFilterPanel", "/>")
    assert "onGenerate=" not in PAGE
    assert "press Generate" not in PAGE.lower()
