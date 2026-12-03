"""HR-099: Salary Payment Process, on a month with no payslips, points at a button that is there.

The empty list said 'Click "Run Payroll for Mar-2027" above', but the only
buttons were "Refresh Payslips" and "Process Payment". The generate button
(which runs payroll for the month) is now labelled "Run Payroll for <month>"
while the month has no payslips, and the hint names whatever the button says.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (
    ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
    / "employee-salary" / "payment-process" / "page.tsx"
)


def test_the_button_is_run_payroll_on_an_empty_month() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "payslipsQ.data.length === 0 ? `Run Payroll for ${month}` : \"Refresh Payslips\"" in source
    assert '{runMut.isPending ? "Generating…" : runLabel}' in source


def test_the_hint_names_the_button() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "Click “{runLabel}” above to generate payslips" in source
    # The old hint hard-coded a label no button carried.
    assert "Click “Run Payroll for {month}” above" not in source
