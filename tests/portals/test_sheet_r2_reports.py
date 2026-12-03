"""Principal Reports, re-tested and failed (bug sheet round 2), the portal half.

BUG-170 one exam is a figure, not a lone dot     BUG-178 / BUG-270 / BUG-287 a printed report of the data
BUG-179 opening a page is not "generated"       BUG-185 schedules offer Excel and PDF
BUG-200 Generate is held from the click         BUG-234 each page's own schedules, no stale report
BUG-235 sort and narrow the table, real lists   BUG-238 Edit for saved reports, deletes ask first
BUG-269 / BUG-290 one download, one Print / PDF        BUG-279 empty reports cannot be exported
BUG-289 filters apply on Generate only (since round 3: by themselves, BUG-034)

There is no JS test runner in this frontend, so these read the source, as RPT-067 does.
The server half is analytics-service/tests/test_sheet_r2_reports.py.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
UI = (ERP / "packages" / "shared-ui" / "src" / "reports.tsx").read_text(encoding="utf-8")
PRINT = (ERP / "packages" / "shared-ui" / "src" / "report-print.ts").read_text(encoding="utf-8")
INDEX = (ERP / "packages" / "shared-ui" / "src" / "index.ts").read_text(encoding="utf-8")
API = (ERP / "packages" / "shared-api" / "src" / "endpoints.ts").read_text(encoding="utf-8")
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "analytics" / "[[...category]]" / "page.tsx").read_text(
    encoding="utf-8"
)


def _between(text: str, start: str, end: str) -> str:
    i = text.index(start)
    return text[i:text.index(end, i)]


def test_bug170_one_exam_is_said_not_drawn_as_a_dot() -> None:
    charts = _between(UI, "export function ReportCharts(", "function LineChart(")
    assert 'ch.type === "line" && (ch.points ?? []).length === 1' in charts
    assert "Only one exam has results so far" in charts
    assert "No exams held yet" in charts


def test_bug178_bug270_bug287_print_is_a_report_of_the_data() -> None:
    assert 'export * from "./report-print";' in INDEX
    build = _between(PRINT, "export function buildReportPrintHtml(", "export function printReportDocument(")
    # its own sheet: size, colours kept, header row on every sheet, rows not split
    assert "@page { size: A4" in build and "print-color-adjust: exact" in build
    assert "thead { display: table-header-group; }" in build and "break-inside: avoid" in build
    # title, the filters in words, the cards, the charts, the table
    for part in ("cardsHtml(report.summary)", "report.charts.map(chartHtml)", "tableHtml(report.columns, report.rows)", "Filters: "):
        assert part in build
    # printed from a frame of its own, so nothing of the page reaches the paper
    frame = PRINT[PRINT.index("export function printReportDocument("):]
    assert 'createElement("iframe")' in frame and "win.print()" in frame
    printing = _between(PAGE, "async function printReport()", "async function onExport(")
    assert "buildReportPrintHtml(" in printing and "printReportDocument(html, fileTitle(r))" in printing
    # a table that only repeats the cards is left off, so the dashboard fits one sheet
    assert "hideTable: mirrorsSummary(r)" in printing
    assert "printIsolated" not in PAGE


def test_bug287_a_print_or_download_uses_the_filters_on_screen() -> None:
    use = _between(PAGE, "async function reportToUse(", "const rowsOf")
    assert "dirty ? cleanFilters(filterValues)" in use


def test_bug179_opening_a_page_is_not_recorded_and_the_log_says_generated() -> None:
    pick = _between(PAGE, "function selectAndRun(", "const dirty =")
    assert "auto: true" in pick
    assert '"report.generated": "Generated"' in UI


def test_bug185_schedules_offer_excel_and_pdf() -> None:
    modal = _between(UI, "export function ScheduleReportModal(", "export function SaveTemplateModal(")
    # Excel and PDF; CSV was dropped beside Excel in round 3 (BUG-029).
    assert 'formats = ["excel", "pdf"]' in modal
    assert 'pdf: { label: "PDF"' in UI


def test_bug200_generate_is_held_from_the_click() -> None:
    gen = _between(PAGE, "async function generate(", "// When the category (route) changes")
    assert "runLock.current" in gen and "runLock.current = true;" in gen and "runLock.current = false;" in gen
    assert "disabled={generating || disabled}" in UI


def test_bug234_a_pages_own_schedules_and_no_stale_report() -> None:
    assert "activeCategory.reports.some((r) => r.key === key)" in PAGE
    assert "startsWith(`${activeCategory.key}.`)" not in PAGE
    assert "if (vars.seq !== runSeq.current) return;" in PAGE


def test_bug235_the_table_sorts_and_narrows_and_the_lists_are_real() -> None:
    table = _between(UI, "export function ReportDataTable(", "// Preview header")
    assert "toggleSort" in table and "aria-sort" in table and 'placeholder="Search rows"' in table
    assert "<ReportDataTable columns={report.columns} rows={report.rows} interactive onView={onView} />" in PAGE
    assert "api.staffFacets()" in PAGE and "department: [...new Map((facetsQ.data?.departments" in PAGE


def test_bug238_saved_reports_can_be_edited_and_deletes_ask() -> None:
    assert "updateReportTemplate: (id: string" in API
    assert "onEdit={canConfigure ? (t) => { setEditingTpl(t)" in PAGE
    assert 'title={confirmDel.kind === "schedule" ? "Delete this schedule?" : "Delete this saved report?"}' in PAGE
    saved = _between(UI, "export function SavedTemplatesTable(", "type ScheduleRow")
    assert "onEdit(r)" in saved


def test_bug269_bug290_one_download_button_and_one_print_button() -> None:
    # Round 3 (BUG-028, BUG-033) made the one download Excel alone.
    assert 'formats={["excel"]} printLabel="Print / PDF"' in PAGE
    header = _between(UI, "export function ReportPreviewHeader(", "function ExportBtn(")
    assert "combineDownloads && csv && excel" in header and "<DownloadMenu" in header


def test_bug279_an_empty_report_cannot_be_exported() -> None:
    assert "export function reportHasData(" in PRINT
    assert "emptyReason={!dirty && !reportHasData(report)" in PAGE
    header = _between(UI, "export function ReportPreviewHeader(", "function ExportBtn(")
    assert "disabled={off}" in header and "{emptyReason && <p" in header


def test_bug289_one_behaviour_for_filters() -> None:
    # Round 3 (BUG-034) removed Generate: a changed filter applies by itself.
    panel = _between(UI, "export function ReportFilterPanel(", "function FilterField(")
    applied = panel[panel.index("if (applyMode)"):panel.index("const generate = onGenerate")]
    assert "<GenerateButton" not in applied
    assert "if (filters.length === 0) return null;" in panel
    assert "applyMode\n            dirty={applying}" in PAGE
    assert "!sameFilters(cleanFilters(filterValues), report.filtersApplied)" in PAGE
