"""Bug sheet round 9 (Principal Portal), Fees & Payments.

BUG-34/35: Fee Plans and fee components have Edit and select-all (bulk delete).
BUG-36: Fee Settings' UPI card keeps the test QR in a fixed side column.
BUG-37: the advance discount is picked from standard percentages (or Other), and
the fees it applies to from the school's fee heads.
BUG-38: the offer cannot end on a past date (the date input and the API).
BUG-39: Invoices keeps one "Collect Fee" (the duplicate shortcut card is gone).
BUG-40: one Fee Payment menu entry with All Fees / Monthly Fees tabs.
BUG-41: Add Fee Payment with an amount above numeric(10, 2) was a 500 ("An
unexpected error occurred"); it is refused as a 422, and the form caps it.
BUG-45: Student Concessions is not in the menu; awards open from Fee Structure.
BUG-46: Fee Day Book prints only the report (printIsolated), packed for paper.
BUG-47: one Download Receipts page, PDF or Excel.
BUG-48: one Download Due Payment entry with All / Detail tabs.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
COMP = WEB / "portals" / "principal" / "components"
LIB = WEB / "portals" / "principal" / "lib"
SIDEBAR = COMP / "shell" / "Sidebar.tsx"
PAY = ERP / "backend" / "payment-service" / "app"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def _nav_tab_of() -> str:
    side = _r(SIDEBAR)
    m = re.search(r"const NAV_TAB_OF: Record<string, string> = \{(.*?)\n\};", side, re.S)
    assert m, "NAV_TAB_OF is gone"
    return m.group(1)


def test_fee_plans_have_edit_and_select_all() -> None:
    page = _r(APP / "setup" / "fees" / "page.tsx")
    assert "startEdit(p)" in page and '"Save Plan" : "Add Plan"' in page
    assert 'label="Select every fee plan"' in page and "<BulkDeleteDialog" in page


def test_fee_components_have_edit_and_select_all() -> None:
    page = _r(APP / "setup" / "fee-structure" / "page.tsx")
    assert "startEdit(c)" in page and "api.updateFeeComponent(c.id, body)" in page
    assert 'label="Select every component"' in page and "onRemoveMany" in page


def test_upi_card_has_a_fixed_qr_column() -> None:
    page = _r(APP / "fees" / "settings" / "page.tsx")
    assert "lg:grid-cols-[1fr_auto]" not in page, "the auto column let the QR card squeeze the form"
    assert "xl:grid-cols-[minmax(0,1fr)_280px]" in page
    assert "<UpiQr amount={1}" in page and "stacked />" in page
    assert "stacked = false" in _r(COMP / "UpiQr.tsx")


def test_advance_discount_offers_standard_percentages_and_fee_heads() -> None:
    page = _r(APP / "fees" / "settings" / "page.tsx")
    assert "const STANDARD_DISCOUNTS = [5, 10, 15, 20, 25];" in page
    assert '<option value="other">Other</option>' in page
    assert "useFeeHeads()" in page and "Add a fee…" in page
    assert "Only on fees named" not in page, "the free-text fee list is replaced by the fee heads"


def test_offer_cannot_end_in_the_past() -> None:
    page = _r(APP / "fees" / "settings" / "page.tsx")
    assert 'type="date" min={today()}' in page
    assert "adv.last_date < today()" in page
    rules = _r(ERP / "backend" / "erp-service" / "app" / "setting_rules.py")
    assert 'if key == "advance_discount":' in rules and "def advance_problem(" in rules


def test_invoices_keep_one_collect_button() -> None:
    page = _r(APP / "billing" / "page.tsx")
    assert ">Collect at the counter<" not in page and "> Collect at the counter</Link>" not in page
    shortcuts = page.split("const shortcuts = [", 1)[1].split("];", 1)[0]
    assert "/payments/student-fee" not in shortcuts
    assert "Collect Fee</Link>" in page


def test_one_fee_payment_entry_with_two_tabs() -> None:
    side = _r(SIDEBAR)
    assert '{ href: "/payments/student-fee", label: "Collect Fee", stage: "Collect" }' in side
    assert 'href: "/payments/monthly-fee"' not in side.split("export const NAV", 1)[1]
    assert '"/payments/monthly-fee": "/payments/student-fee"' in _nav_tab_of()
    tabs = _r(COMP / "FeeTabs.tsx")
    assert 'label: "All Fees", href: "/payments/student-fee"' in tabs
    assert 'label: "Monthly Fees", href: "/payments/monthly-fee"' in tabs
    assert '<FeePaymentTabs current="all" />' in _r(APP / "payments" / "student-fee" / "page.tsx")
    assert '<FeePaymentTabs current="monthly" />' in _r(APP / "payments" / "monthly-fee" / "page.tsx")


def test_amounts_are_capped_to_what_the_database_holds() -> None:
    schemas = _r(PAY / "schemas.py")
    assert 'MAX_AMOUNT = Decimal("99999999.99")' in schemas
    for cls in ("class InvoiceCreate", "class PaymentCreate", "class InvoiceFineIn"):
        body = schemas.split(cls, 1)[1].split("\nclass ", 1)[0]
        assert "le=MAX_AMOUNT" in body, f"{cls} amount is not capped"
    form = _r(COMP / "FeeStudentForm.tsx")
    assert "max: MAX_AMOUNT" in form
    assert "export const MAX_AMOUNT = 99999999.99;" in _r(LIB / "fees.ts")


def test_a_failed_run_says_how_far_it_got() -> None:
    form = _r(COMP / "FeeStudentForm.tsx")
    assert "progress.current.done = done;" in form
    assert "already recorded, so do not submit them again" in form
    assert "was raised but not marked paid" in form


def test_student_concessions_left_the_menu_but_still_opens() -> None:
    menu = _r(SIDEBAR).split("export const NAV", 1)[1]
    assert 'href: "/fees/concessions"' not in menu
    assert '"/fees/concessions": "/setup/fee-structure"' in _nav_tab_of()
    assert (APP / "fees" / "concessions" / "page.tsx").exists()
    assert 'href="/fees/concessions"' in _r(APP / "setup" / "fee-structure" / "page.tsx")


def test_day_book_prints_only_the_report() -> None:
    page = _r(APP / "fees" / "day-book" / "page.tsx")
    assert "onClick={() => window.print()}" not in page
    assert "printIsolated(" in page and "print-root" in page


def test_one_receipts_download_in_either_format() -> None:
    page = _r(APP / "reports" / "receipt-pdf" / "page.tsx")
    assert 'const FORMATS = ["PDF", "Excel"] as const;' in page
    assert "downloadXlsx(r.file" in page and "downloadPdf(r.file" in page
    assert '<PageTitle>{"Download Payment Receipts"}</PageTitle>' in page
    menu = _r(SIDEBAR).split("export const NAV", 1)[1]
    assert 'href: "/reports/receipt-details"' not in menu
    assert '"/reports/receipt-details": "/reports/receipt-pdf"' in _nav_tab_of()


def test_one_due_payment_entry_with_two_tabs() -> None:
    menu = _r(SIDEBAR).split("export const NAV", 1)[1]
    assert 'href: "/reports/due-payment-detail"' not in menu
    assert '"/reports/due-payment-detail": "/reports/due-payment"' in _nav_tab_of()
    assert '<DueReportTabs current="all" />' in _r(APP / "reports" / "due-payment" / "page.tsx")
    assert '<DueReportTabs current="detail" />' in _r(APP / "reports" / "due-payment-detail" / "page.tsx")
