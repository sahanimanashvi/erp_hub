"""TCH-016: printing an open payslip leaves out the My Payslips page underneath it."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)" / "payslips" / "page.tsx"


def test_the_page_under_an_open_payslip_is_hidden_for_print() -> None:
    source = PAGE.read_text(encoding="utf-8")
    wrapper = source.index('<div className={view ? "print:hidden" : undefined}>')
    assert wrapper < source.index('<PageHeader title="My Salary"') < source.index("<PayslipModal slip=")


def test_the_payslip_prints_in_the_page_flow() -> None:
    assert "print:static print:bg-white" in PAGE.read_text(encoding="utf-8")
