"""The collection summary is the platform's authoritative money figure.

The Billing screen used to compute Billed / Collected / Outstanding by adding up
the invoices it happened to have fetched — one page, capped at 100 — while
labelling the result with no qualifier. Across a real ledger that understated
what schools owed by 81% and put Billing 5x adrift from the Dashboard, which had
always asked the database. These tests pin the two things that made the numbers
wrong: the totals must come from an aggregate, and the status counts must
distinguish "still owes something" from "has paid nothing".
"""

from __future__ import annotations

import os
from decimal import Decimal

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import fees  # noqa: E402
from app.schemas import CollectionSummary  # noqa: E402


class _FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _FakeDb:
    """Answers the two shapes collection_summary asks for: scalar aggregates and
    one grouped count. Nothing here pages, which is the point — the route must
    not be reading rows."""

    def __init__(self, *, billed, collected, live_count, by_status):
        self._scalars = [billed, collected, live_count]
        self._by_status = by_status
        self.executed = 0

    async def scalar(self, _stmt):
        return self._scalars.pop(0)

    async def execute(self, _stmt):
        self.executed += 1
        return _FakeResult(list(self._by_status.items()))


@pytest.mark.asyncio
async def test_totals_come_from_the_database_not_from_a_page_of_rows():
    db = _FakeDb(
        billed=Decimal("5054520"), collected=Decimal("3963520"), live_count=364,
        by_status={"paid": 261, "partial": 50, "unpaid": 52, "cancelled": 1},
    )
    out: CollectionSummary = await fees.collection_summary(student_id=None, _=None, db=db)

    assert out.invoices == 364
    assert out.total_billed == Decimal("5054520")
    assert out.total_collected == Decimal("3963520")
    # The figure the old page understated by ₹8,89,000.
    assert out.outstanding == Decimal("1091000")


@pytest.mark.asyncio
async def test_partly_paid_and_wholly_unpaid_are_counted_separately():
    """The KPI said "13 unpaid" while the page's own Unpaid filter returned 52
    rows — the card was counting one thing and the filter another."""
    db = _FakeDb(
        billed=Decimal("100"), collected=Decimal("40"), live_count=3,
        by_status={"paid": 261, "partial": 50, "unpaid": 52},
    )
    out = await fees.collection_summary(student_id=None, _=None, db=db)

    assert out.unpaid_count == 52          # what the Unpaid filter returns
    assert out.partial_count == 50
    assert out.pending_count == 102        # everyone who still owes something
    assert out.paid_count == 261


@pytest.mark.asyncio
async def test_pending_status_is_read_as_unpaid():
    """Invoices are raised with status "pending" and the UI calls that "unpaid".
    Counting only the literal string "unpaid" would silently report zero on a
    ledger that has never taken a payment."""
    db = _FakeDb(
        billed=Decimal("500"), collected=Decimal("0"), live_count=5,
        by_status={"pending": 5},
    )
    out = await fees.collection_summary(student_id=None, _=None, db=db)
    assert out.unpaid_count == 5
    assert out.collection_rate_pct == 0.0


@pytest.mark.asyncio
async def test_collection_rate_is_reported_not_recomputed_per_screen():
    db = _FakeDb(
        billed=Decimal("1000"), collected=Decimal("780"), live_count=10,
        by_status={"paid": 7, "partial": 2, "unpaid": 1},
    )
    out = await fees.collection_summary(student_id=None, _=None, db=db)
    assert out.collection_rate_pct == 78.0


@pytest.mark.asyncio
async def test_an_empty_ledger_does_not_divide_by_zero():
    db = _FakeDb(billed=Decimal("0"), collected=Decimal("0"), live_count=0, by_status={})
    out = await fees.collection_summary(student_id=None, _=None, db=db)
    assert out.invoices == 0
    assert out.outstanding == Decimal("0")
    assert out.collection_rate_pct == 0.0


@pytest.mark.asyncio
async def test_overdue_and_refunded_bills_are_in_the_counts():
    """Finance flow test 2026-12-02: a paid bill with part of it refunded
    ("partially_refunded") and unpaid bills past their date ("overdue") were in
    no bucket, so paid + pending fell short of the invoices counted."""
    db = _FakeDb(
        billed=Decimal("14850"), collected=Decimal("11800"), live_count=8,
        by_status={"paid": 4, "partially_refunded": 1, "pending": 1, "overdue": 2, "cancelled": 1},
    )
    out = await fees.collection_summary(student_id=None, _=None, db=db)
    assert out.paid_count == 5
    assert out.unpaid_count == 3
    assert out.paid_count + out.pending_count == out.invoices
