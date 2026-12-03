"""PAI-007 — the Parent Assistant quotes the figures the Fees page shows.

A parent asked "How much fee is outstanding for QA Student One?" while looking
at that child's Fees page. The page said ₹11,350 billed and ₹8,450 outstanding;
the assistant answered ₹12,250 and ₹9,350. The ₹900 between them was one
cancelled invoice — "Transport — Route 1 / Civil Lines" — which the assistant
counted as both billed and due.

The parent has no way to tell which number is the school's claim, which is the
part that matters: a chat answer that contradicts the screen it is sitting on
is worse than no answer.

These tests are database-free, as the whole erp-backend CI job is. They pin two
things: the rule in the SQL, and that the sentence quotes the outstanding the
query worked out rather than re-deriving it as billed − paid (which is how the
cancelled invoice crept back in even where it had been filtered out).
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import assistant  # noqa: E402

SQL = assistant._CHILD_FEES_SQL


def test_pai_007_billed_leaves_cancelled_invoices_out():
    assert "SUM(amount) FILTER (WHERE status <> 'cancelled')" in SQL, (
        "billed must skip cancelled invoices, as the Fees page does"
    )


def test_pai_007_outstanding_counts_only_what_is_still_payable():
    assert "FILTER (WHERE status NOT IN ('paid','cancelled'))" in SQL
    assert "GREATEST(amount - amount_paid, 0)" in SQL, (
        "each invoice floors at zero, so an overpayment is not a debt in reverse"
    )


def test_pai_007_the_due_count_skips_cancelled_invoices_too():
    # "(N due)" used to be COUNT(*) FILTER (WHERE status<>'paid'), which counts
    # every cancelled bill as still due.
    assert "COUNT(*) FILTER (WHERE status NOT IN ('paid','cancelled')) due" in SQL


def test_pai_007_paid_stays_over_every_invoice():
    # Money handed over before a bill was voided was still handed over, and a
    # receipt exists for it.
    assert "COALESCE(SUM(amount_paid),0) paid" in SQL


class _Row:
    def __init__(self, billed, paid, outstanding, due):
        self.billed, self.paid, self.outstanding, self.due = billed, paid, outstanding, due


class _Result:
    def __init__(self, row):
        self._row = row

    def first(self):
        return self._row


class _Db:
    """Answers the one query with the figures the database would return."""

    def __init__(self, row):
        self._row = row
        self.queries: list[str] = []

    async def execute(self, stmt, params=None):
        self.queries.append(str(stmt))
        return _Result(self._row)


class _Kid:
    id = "child-1"
    first_name = "QA"
    last_name = "Student One"


def test_pai_007_the_answer_quotes_the_query_not_billed_minus_paid(monkeypatch):
    """The tester's own figures, as the database would hand them back."""
    monkeypatch.setattr(assistant, "_children", _fake_children)
    db = _Db(_Row(billed=11350, paid=2900, outstanding=8450, due=9))
    answer = asyncio.run(assistant.parent_child_fees(db, _principal()))

    assert "₹11,350 billed" in answer
    assert "₹2,900 paid" in answer
    assert "₹8,450 outstanding" in answer, "the page says ₹8,450; so must the assistant"
    assert "9 unpaid invoices" in answer
    # The old sentence said billed − paid, which would read ₹8,450 here only by
    # luck: with the cancelled invoice back in billed it read ₹9,350.
    assert "₹9,350" not in answer


async def _fake_children(db, p):
    return [_Kid()]


def _principal():
    class _P:
        user_id = "user-1"
        school_id = "school-1"

    return _P()
