"""STU-077: the student profile's Fees card agrees with the invoice register.

For a pupil whose Rs 900 transport invoice had been cancelled, the profile's
Fees card read Total Rs 12,250 / Due Rs 9,350 while the register read
Rs 11,350 / Rs 8,450 - the card was Rs 900 higher, the cancelled invoice's
worth. The card also showed "pending" on an invoice the register called
"Overdue", because it printed the stored status and the register works overdue
out from the due date.

Both figures are now taken through the shared helpers in the principal portal's
fees lib, so a screen cannot quote its own arithmetic. These read the source:
the defect was a missing filter and a raw status, both visible without a
browser.
"""

from __future__ import annotations

import pathlib

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
PROFILE = WEBSITE / "app" / "(principal)" / "app" / "(app)" / "students" / "[id]" / "page.tsx"
FEES_LIB = WEBSITE / "portals" / "principal" / "lib" / "fees.ts"
REGISTER = WEBSITE / "app" / "(principal)" / "app" / "(app)" / "billing" / "page.tsx"


def _fee_block() -> str:
    source = PROFILE.read_text()
    start = source.index("const fees = useMemo")
    return source[start : source.index("}, [", start)]


def test_the_card_leaves_cancelled_invoices_out_of_its_sums() -> None:
    block = _fee_block()
    assert "liveInvoices(invoices)" in block, (
        "the Fees card sums every invoice, including ones the school has voided"
    )
    for name in ("total", "paid"):
        assert f"const {name} = live.reduce" in block, f"{name} is not summed from the live list"


def test_the_card_cannot_show_a_negative_amount_owed() -> None:
    assert "Math.max(0, total - paid)" in _fee_block()


def test_the_invoice_rows_are_labelled_as_the_register_labels_them() -> None:
    source = PROFILE.read_text()
    assert "{deriveInvoiceStatus(i)}" in source, "the card prints the stored status raw"
    assert "{i.status}</Badge>" not in source


def test_the_helpers_are_shared_rather_than_copied_into_the_page() -> None:
    """The point of the fix is one definition, not a better private one."""
    assert 'from "@principal/lib/fees"' in PROFILE.read_text()
    lib = FEES_LIB.read_text()
    assert "export const liveInvoices" in lib
    assert "export function deriveInvoiceStatus" in lib


def test_the_shared_rule_is_the_registers_rule() -> None:
    """Overdue is derived from the due date, and cancelled is its own label.

    If the register's own deriveStatus ever changes, this is the test that
    should fail and send someone to the shared helper.
    """
    lib = FEES_LIB.read_text()
    start = lib.index("export function deriveInvoiceStatus")
    shared = lib[start:]
    for fragment in (
        'if (inv.status === "cancelled") return "Cancelled"',
        'if (inv.status === "paid") return "Paid"',
        'if (inv.status === "partial") return "Partial"',
        'new Date(inv.due_date) < new Date() ? "Overdue" : "Pending"',
    ):
        assert fragment in shared, f"the shared rule lost: {fragment}"
        assert fragment in REGISTER.read_text(), f"the register no longer agrees on: {fragment}"
