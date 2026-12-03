"""Teacher bug sheet, TEST 2, BUG-017: Employee Salary had View and Print only.

A payslip now downloads as a PDF and as an Excel workbook, and the history as
both. There is no server-side payslip PDF for staff (the principal's Print
Payslip prints from the browser too), so the files are built in the browser by
the principal portal's dependency-free writers, re-exported for staff.
"""

from __future__ import annotations

import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
PAGE = WEB / "app" / "(staff)" / "staff" / "(app)" / "payslips" / "page.tsx"
EXPORTS = WEB / "portals" / "staff" / "lib" / "exports.ts"


def _src() -> str:
    return PAGE.read_text(encoding="utf-8")


def test_the_staff_exports_reuse_the_principals_writers() -> None:
    src = EXPORTS.read_text(encoding="utf-8")
    assert 'from "@principal/lib/exports"' in src
    assert "downloadPdf" in src and "downloadXlsx" in src


def test_an_open_payslip_downloads_as_pdf_and_excel() -> None:
    modal = _src().split("function PayslipModal", 1)[1]
    assert "onClick={() => slipPdf(slip, name, school)}" in modal
    assert 'downloadXlsx(slipFile(slip, "xlsx"), slipRows(slip, name, school), "Payslip")' in modal
    assert "Download PDF" in modal and "Excel" in modal
    assert "window.print()" in modal, "Print stays"


def test_the_history_exports_as_pdf_and_excel() -> None:
    src = _src()
    assert "historyPdf(slips," in src
    assert 'downloadXlsx("payslip-history.xlsx", [HISTORY_HEAD, ...slips.map(historyRow)], "Payslips")' in src


def test_the_pdf_writes_rupees_the_font_can_print() -> None:
    src = _src()
    assert "Rs. ${n.toLocaleString(\"en-IN\")}" in src
