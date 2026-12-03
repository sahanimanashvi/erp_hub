"""Principal Reports, bug sheet round 3 (TEST 2), the portal half.

BUG-024 Exam Performance labels are whole and wrapped     BUG-025 / BUG-032 / BUG-037 the print is a document
BUG-026 no lone report tile, no Generate                  BUG-027 Apply on a saved report scrolls and says so
BUG-028 / BUG-033 one download: Excel                     BUG-029 schedules offer Excel and PDF
BUG-030 an address without an @ is told it needs one      BUG-031 bars carry their figure, on their scale
BUG-034 filters apply by themselves                       BUG-035 the donut's total and each slice's amount

There is no JS test runner in this frontend, so these read the source, as RPT-067 does.
The server half is analytics-service/tests/test_sheet_r3_reports.py.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
UI = (ERP / "packages" / "shared-ui" / "src" / "reports.tsx").read_text(encoding="utf-8")
PRINT = (ERP / "packages" / "shared-ui" / "src" / "report-print.ts").read_text(encoding="utf-8")
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "analytics" / "[[...category]]" / "page.tsx").read_text(
    encoding="utf-8"
)


def _between(text: str, start: str, end: str) -> str:
    i = text.index(start)
    return text[i:text.index(end, i)]


def test_bug024_line_labels_are_whole_and_under_their_points() -> None:
    line = _between(UI, "function LineChart(", "function BarChart(")
    assert "justify-between" not in line  # labels spread edge to edge ran into each other
    assert "break-words" in line and "gridTemplateColumns" in line
    assert "chartValueText(p.value, chart)" in line
    one = _between(UI, 'ch.type === "line" && (ch.points ?? []).length === 1', "<DonutChart")
    assert "break-words" in one


def test_bug025_bug032_the_print_is_a_document_with_the_school_and_time_once() -> None:
    build = _between(PRINT, "export function buildReportPrintHtml(", "export function printReportDocument(")
    # no page margin, so the browser prints no header or footer of its own
    # (the title with the school's name again, the date and time, the address)
    assert "margin: 0; }" in build and '<table class="sheet">' in build
    assert '<div class="sp-top"></div>' in build and '<div class="sp-bot"></div>' in build
    # the time once: when it was generated, no second "Printed" line
    assert "Printed " not in build and build.count("reportWhen(") == 1
    assert build.count("opts.schoolName ?") == 1
    # figures as a list, not the screen's tiles
    cards = _between(PRINT, "function cardsHtml(", "function tableHtml(")
    assert '<table class="kv">' in cards and "<h2>Summary</h2>" in cards


def test_bug026_a_lone_report_has_no_tile_to_pick_it() -> None:
    # Counted over the built reports since round 6 (BUG-009): the tiles are those.
    assert "{builtReports.length > 1 && (" in PAGE
    grid = PAGE[PAGE.index("{builtReports.length > 1 && ("):]
    assert grid.index("<ReportTypeGrid") < grid.index(")}")


def test_bug027_apply_scrolls_to_the_report_and_says_so() -> None:
    apply = _between(PAGE, "async function applySaved(", "if (!canView)")
    assert 'reportRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })' in apply
    assert "notify(`Report applied: ${t.name}`)" in apply
    assert "onApply={(t) => void applySaved(t)}" in PAGE
    assert '<div ref={reportRef} className="scroll-mt-24' in PAGE


def test_bug028_bug033_the_one_download_is_excel() -> None:
    assert 'formats={["excel"]} printLabel="Print / PDF"' in PAGE
    assert "combineDownloads" not in PAGE
    assert "downloadCsv" not in PAGE and "downloadXlsx(`${base}.xlsx`" in PAGE


def test_bug029_schedules_offer_excel_and_pdf() -> None:
    modal = _between(UI, "export function ScheduleReportModal(", "export function SaveTemplateModal(")
    assert 'formats = ["excel", "pdf"]' in modal
    # a schedule made with CSV keeps it until it is changed
    assert "initial?.export_format && !formats.includes(initial.export_format)" in modal


def test_bug030_an_address_without_an_at_is_told_it_needs_one() -> None:
    check = _between(UI, "export function emailProblem(", "export function ScheduleReportModal(")
    assert "An e-mail address needs an @, like name@school.com." in check
    modal = _between(UI, "export function ScheduleReportModal(", "export function SaveTemplateModal(")
    assert "list.map(emailProblem)" in modal and "Not an e-mail address" not in modal


def test_bug031_bars_carry_their_figure_on_their_scale() -> None:
    bar = _between(UI, "function BarChart(", "function DonutChart(")
    assert "chart.max ??" in bar and "chartValueText(p.value, chart)" in bar
    assert "max-w-[48px]" in bar  # one bar is a bar, not a block across the card
    assert 'printColorAdjust: "exact"' in bar


def test_bug034_filters_apply_by_themselves() -> None:
    panel = _between(UI, "export function ReportFilterPanel(", "function FilterField(")
    applied = panel[panel.index("if (applyMode)"):panel.index("const generate = onGenerate")]
    assert "<GenerateButton" not in applied and "Generate" not in applied
    effect = _between(PAGE, "const wanted =", "/** Run the report again")
    assert "setTimeout(" in effect and "APPLY_AFTER_MS" in effect and "quiet: true" in effect
    # the stale-answer guard still holds, and a failed run is not retried in a loop
    assert "if (vars.seq !== runSeq.current) return;" in PAGE
    assert "askedRef.current = `${body.reportKey}|${filtersKey(body.filters)}`;" in PAGE
    assert "press Generate" not in PAGE


def test_bug035_the_donut_says_its_total_and_each_slice() -> None:
    facts = _between(UI, "export function donutFacts(", "// ---")
    assert "totalText" in facts and "totalCount" in facts
    donut = _between(UI, "function DonutChart(", "// ---")
    assert "facts.totalText" in donut and "facts.totalCount" in donut
    assert "[r.value, r.count, r.pct]" in donut and "justify-between" not in donut
    assert "donutFacts(" in PRINT
