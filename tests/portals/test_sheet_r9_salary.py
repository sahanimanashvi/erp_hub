"""Bug sheet round 9 (Principal Portal), HR & Payroll: salary.

BUG-99: Assign Salary Structure: the salary flow strip; template heads land in
the box their name says (whole words, fixed or percentage); only employees with
a structure are listed, with their figures; a template deducting PF/ESI/PT that
a Payroll Rule also deducts is flagged; no later effective month; pending
payslips made before the change can be brought up to it. One-page guide in
docs/qa/Assign_Salary_Structure_Flow.md.
BUG-100: Salary Revisions: no revision for an employee without a structure or
from a later month; pending payslips are regenerated at the new pay after
saving (the server pays arrears only for paid months).
BUG-101: the Salary Month list is the current financial year (Apr..Mar), with a
Financial Year picker for the year before.
BUG-102: the statutory-deductions note on Assign Salary Structure.
BUG-103/104: Create Salary Payment previews the breakdown from the server and
shows which Payroll Rules are active.
BUG-121/125/126: salary, loan and leaving notices route on the staff bell.
BUG-122: the staff portal shows every month's salary status.
BUG-123: Process Employee Salary exports the statement (PDF / Excel).
BUG-124: approved loans export, and each approval downloads as a PDF.
BUG-125: the staff portal lists the employee's salary loans.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
SAL = APP / "employee-salary"
PRIN = WEB / "portals" / "principal"
STAFF_APP = WEB / "app" / "(staff)" / "staff" / "(app)"
API = ERP / "packages" / "shared-api" / "src"
REPO = ERP.parent


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


# ---------------------------------------------------------------- BUG-101

def test_salary_months_are_one_financial_year() -> None:
    lib = _r(PRIN / "lib" / "salary-month.ts")
    body = lib[lib.index("export function salaryMonths("):lib.index("export const SALARY_MONTHS")]
    assert "return fyMonths(fyStartYear(today));" in body
    assert "length: 12" in lib and "k < 24" not in lib
    assert "[cur, cur - 1]" in lib  # the Financial Year picker: this year and the one before


def test_every_payroll_screen_uses_the_financial_year_picker() -> None:
    for page in ("create-payment", "payment-process", "print-payslip", "delete-pending"):
        src = _r(SAL / page / "page.tsx")
        assert "<SalaryMonthPicker value={month}" in src, page
        assert "SALARY_MONTHS" not in src, page
    picker = _r(PRIN / "components" / "SalaryMonthPicker.tsx")
    assert 'aria-label="Financial year"' in picker and "fyMonths(shownFy)" in picker


# ---------------------------------------------------------------- BUG-99 / 102

def test_assign_structure_note_and_rules() -> None:
    src = _r(SAL / "assign-structure" / "page.tsx")
    assert "Statutory deductions (PF, ESI, PT) are applied separately at salary run" in src
    assert "<PayrollRulesBadge />" in src
    assert "statutoryClashes(chosenDef.heads, rulesOn)" in src


def test_assign_structure_flow_and_list() -> None:
    src = _r(SAL / "assign-structure" / "page.tsx")
    assert "data-salary-flow" in src and '["Assign Structure", null]' in src
    assert ".filter((s) => hasStructure(payrollOf(s)))" in src  # not rows of dashes
    assert "Net (before PF/ESI/PT)" in src
    assert "formRef.current?.scrollIntoView" in src
    assert 'max={thisMonth()}' in src and "effectiveFrom > thisMonth()" in src
    assert "api.runPayroll(it.month, { staff_id: it.staff_id, replace: true })" in src
    assert "looksLike(" not in src


def test_template_heads_map_by_whole_word() -> None:
    lib = _r(PRIN / "lib" / "salary-structure.ts")
    box = lib[lib.index("export function boxOf("):lib.index("export function statutoryClashes(")]
    assert r"\bda\b|dearness" in box and r"\bhra\b|house\s*rent" in box and r"\bbasic\b" in box
    page = _r(SAL / "assign-structure" / "page.tsx")
    assert "box[b] += t.valueOf(h);" in page
    assert "!namedBasic" in page  # a template without a Basic head keeps the old reading


def test_the_flow_guide_exists() -> None:
    doc = _r(REPO / "docs" / "qa" / "Assign_Salary_Structure_Flow.md")
    for step in ("Salary Head", "Salary Structure", "Assign Salary Structure", "Payroll Rules", "Create Salary", "Process Employee Salary"):
        assert step in doc, step


# ---------------------------------------------------------------- BUG-100

def test_revisions_guard_and_regenerate() -> None:
    src = _r(SAL / "revisions" / "page.tsx")
    assert "const noStructure = !!person && !hasComponents(person);" in src
    assert "max={monthEnd()}" in src and "disabled={apply.isPending || blocked" in src
    # The server now regenerates the pending payslips as it saves (Principal
    # TEST 3 BUG-100, tests/portals/test_sheet_r12_salary.py); the page reports them.
    assert "const regen = r.regenerated ?? [];" in src
    assert "(a.regenerated ?? []).length" in src
    assert "api.runPayroll(" not in src


# ---------------------------------------------------------------- BUG-103 / 104

def test_create_payment_preview_and_rules_badge() -> None:
    src = _r(SAL / "create-payment" / "page.tsx")
    assert "<PayrollRulesBadge />" in src
    assert "<PayrollPreviewCard month={isoMonth} staffId={scopeId}" in src
    comp = _r(PRIN / "components" / "PayrollPreview.tsx")
    assert "api.payrollPreview(month, staffId)" in comp
    assert "Payroll Rules active:" in comp
    endpoints = _r(API / "endpoints.ts")
    assert "/api/erp/hr/payroll/preview?month=" in endpoints


# ---------------------------------------------------------------- BUG-123 / 124

def test_process_salary_exports_the_statement() -> None:
    src = _r(SAL / "payment-process" / "page.tsx")
    assert 'exportStatement("pdf")' in src and 'exportStatement("xlsx")' in src
    assert "downloadPdf(" in src and "downloadXlsx(" in src


def test_loans_export_and_approval_file() -> None:
    approved = _r(SAL / "approved-loan" / "page.tsx")
    assert 'exportLoans("pdf", filtered, school)' in approved and 'exportLoans("xlsx", filtered, school)' in approved
    assert "loanApprovalPdf(r, school)" in approved
    approve = _r(SAL / "approve-loan" / "page.tsx")
    assert "Download approval (PDF)" in approve


# ---------------------------------------------------------------- staff portal

def test_staff_bell_routes_salary_and_loan_notices() -> None:
    top = _r(WEB / "portals" / "staff" / "components" / "shell" / "Topbar.tsx")
    assert 'salary: "/payslips"' in top and 'loan: "/payslips#loans"' in top


def test_staff_payslips_show_every_month_and_loans() -> None:
    src = _r(STAFF_APP / "payslips" / "page.tsx")
    assert "function payMonths(" in src and "export function payMonths(" not in src
    assert "months.map((m) =>" in src and "not generated" in src
    assert "api.myStaffLoans()" in src and 'id="loans"' in src
