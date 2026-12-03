"""PP-036 / PP-109 — the parent's Dashboard and Fees page quote the same figures.

The school voided two ₹2,000 invoices for one child and a ₹900 transport bill
for the other, and the Dashboard's Fee Status card and the Fees page disagreed
on "Billed" by exactly those amounts (PP-036). They now agree, and on the rule
PP-109 asks for: Billed is every invoice raised, cancelled ones included.

Paid stays over every invoice: money handed over before a bill was voided was
still handed over. Outstanding counts only what is still payable.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.people import fee_totals  # noqa: E402


class _Invoice:
    """The four columns the sums read, as the query returns them."""

    def __init__(self, amount: float, amount_paid: float, status: str):
        self.amount = amount
        self.amount_paid = amount_paid
        self.status = status


def test_pp_036_a_cancelled_invoice_is_billed_but_not_owed():
    # S3 as the tester found him: ₹1,820 of live bills, ₹1,500 paid, and two
    # ₹2,000 invoices the school cancelled.
    rows = [
        _Invoice(1500, 1500, "paid"),
        _Invoice(320, 0, "pending"),
        _Invoice(2000, 0, "cancelled"),
        _Invoice(2000, 0, "cancelled"),
    ]
    t = fee_totals(rows)
    assert t["billed"] == 5820
    assert t["paid"] == 1500
    assert t["outstanding"] == 320


def test_pp_036_a_part_paid_bill_that_is_later_cancelled_keeps_its_payment():
    """Billed and paid are history and stay over every invoice; owed does not."""
    rows = [_Invoice(900, 400, "cancelled")]
    t = fee_totals(rows)
    assert t["billed"] == 900
    assert t["paid"] == 400
    assert t["outstanding"] == 0


def test_pp_036_outstanding_is_only_what_is_still_payable():
    rows = [
        _Invoice(1000, 1000, "paid"),       # settled
        _Invoice(500, 200, "partial"),      # ₹300 still due
        _Invoice(700, 0, "pending"),        # ₹700 still due
        _Invoice(900, 0, "cancelled"),      # withdrawn
    ]
    t = fee_totals(rows)
    assert t["billed"] == 3100
    assert t["paid"] == 1200
    assert t["outstanding"] == 1000


def test_pp_036_an_overpayment_is_not_a_debt_in_reverse():
    rows = [_Invoice(500, 600, "partial")]
    assert fee_totals(rows)["outstanding"] == 0


def test_pp_036_a_child_with_no_invoices_is_all_zeroes():
    t = fee_totals([])
    assert (t["billed"], t["paid"], t["outstanding"]) == (0, 0, 0)


def test_pp_109_total_billed_counts_every_invoice():
    # The case's own data for S1: Term 1 ₹5,000 unpaid, Bus ₹1,200 paid, Late fee
    # ₹100 cancelled -> Total Billed ₹6,300, Paid ₹1,200, Outstanding ₹5,000.
    rows = [
        _Invoice(5000, 0, "pending"),
        _Invoice(1200, 1200, "paid"),
        _Invoice(100, 0, "cancelled"),
    ]
    t = fee_totals(rows)
    assert (t["billed"], t["paid"], t["outstanding"]) == (6300, 1200, 5000)
