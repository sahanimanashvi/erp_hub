"""Principal bug sheet, round 2, BUG-357: "on the print preview the text and
top, bottom and body alignment is not arranged; make them arrange as per the
page fit".

The old print dropped the notice into the page in a narrow column, under the
shared letterhead as well as its own heading, with the signature floating after
the body. A notice now prints as an A4 sheet (NoticeSheet): header (the saved
letterhead or the school's name) at the top, reference and date, the title, the
body in the space left, and the signature and footer at the foot - and the
preview beside the editor is that sheet. The body's text size is fitted so the
notice stays on one page; "Notices per page" (1, 2 or 4 to a sheet), a dead
control before, now lays out that many copies.
"""

from __future__ import annotations

import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
BOARD = (WEB / "app" / "(principal)" / "app" / "(app)" / "communication" / "notice-board" / "page.tsx").read_text(encoding="utf-8")
SHEET = (WEB / "portals" / "principal" / "components" / "NoticeSheet.tsx").read_text(encoding="utf-8")


def test_the_sheet_is_a4_with_its_parts_in_place() -> None:
    assert "export const SHEET_MM = { w: 210, h: 296 };" in SHEET
    assert "width: `${SHEET_MM.w}mm`" in SHEET
    cell = SHEET[SHEET.index("function Cell("):SHEET.index("export function NoticeSheet(")]
    # Header, then reference and date, then title, then a body that takes the
    # space left, then the footer, in that order.
    order = ["LetterheadHeader", "Ref: {paper.refNo}", "{paper.title.trim() || \"Notice\"}", "flex-1", "LetterheadFooter"]
    at = [cell.index(x) for x in order]
    assert at == sorted(at)
    assert "flex min-h-0 flex-col" in cell


def test_the_text_is_fitted_to_one_page() -> None:
    fit = SHEET[SHEET.index("export function useNoticeFit("):]
    assert "while (el.scrollHeight > el.clientHeight + 1 && pt > L.min)" in fit
    assert "overflow: el.scrollHeight > el.clientHeight + 1" in fit


def test_it_prints_alone_on_a4_with_no_margins_and_the_preview_matches() -> None:
    assert '<div aria-hidden className="print-root' in BOARD and "data-print-own-look" in BOARD
    assert '<style media="print">{"@page { size: A4 portrait; margin: 0; }"}</style>' in BOARD
    assert "<NoticeSheetPreview paper={composerPaper} fontPt={fit.fontPt} />" in BOARD
    assert "<NoticeSheet paper={paper} fontPt={fit.fontPt} bodyRef={fit.bodyRef}" in BOARD


def test_notices_per_page_is_wired() -> None:
    assert "setPerPage(Number(e.target.value) as 1 | 2 | 4)" in BOARD
    assert "1: { cols: 1, rows: 1," in SHEET and "2: { cols: 1, rows: 2," in SHEET and "4: { cols: 2, rows: 2," in SHEET
