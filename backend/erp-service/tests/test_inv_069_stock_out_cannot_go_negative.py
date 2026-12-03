"""INV-069 — the server refuses an issue that would take stock below zero.

Two tabs were opened on Product Inventory Out, both set to issue the last five
units of "QA Race Pen", and both submitted. Both were accepted: the stock book
held two identical OUT rows and Product Stock read Opening 5, Stock In 0, Stock
Out 10, Available **-5**.

The "Insufficient stock" check existed only in the browser, against the figure
that tab happened to have loaded. Each tab checked 5 against 5 and was right, as
far as it knew; nothing on the server compared them.

The rule now lives where the numbers do. `_assert_stock_available` works stock
out the same way the portal's `useInventory` does - a product's opening quantity
plus every `inv-stock-in` minus every `inv-stock-out` - and refuses an issue
larger than that. It takes a transaction-scoped advisory lock on the school's
product first, so two issues racing for the last units are decided one after the
other instead of both reading the same "available".

These tests drive the guard with a stand-in session, so the arithmetic, the
refusal and the lock are all checked without a database.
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

import pytest  # noqa: E402
from skolar_common.exceptions import ConflictError  # noqa: E402

from app.api.routes import records  # noqa: E402


class FakeSession:
    """Answers `scalar` from a queue and remembers what `execute` was given.

    The guard asks for three figures in order: the product's opening quantity,
    everything received, everything already issued.
    """

    def __init__(self, opening: float, received: float, issued: float) -> None:
        self._answers = [opening, received, issued]
        self.executed: list[str] = []

    async def execute(self, statement, params=None):  # noqa: ANN001
        self.executed.append(str(statement))
        return None

    async def scalar(self, statement):  # noqa: ANN001
        return self._answers.pop(0)


def _check(opening: float, received: float, issued: float, qty: object, product: str = "QA Race Pen"):
    db = FakeSession(opening, received, issued)
    asyncio.run(
        records._assert_stock_available(
            db, school_id="school-1", data={"product": product, "qty": qty}
        )
    )
    return db


def test_issuing_what_is_on_the_shelf_is_allowed() -> None:
    _check(opening=5, received=0, issued=0, qty=5)


def test_issuing_more_than_is_on_the_shelf_is_refused() -> None:
    with pytest.raises(ConflictError) as raised:
        _check(opening=5, received=0, issued=0, qty=6)
    assert "only 5 in stock" in str(raised.value)


def test_the_second_tab_in_the_race_is_refused() -> None:
    """The case itself: tab 1's five units are already issued when tab 2 lands."""
    with pytest.raises(ConflictError) as raised:
        _check(opening=5, received=0, issued=5, qty=5)
    # The real figure, not the five the tab still had on screen.
    assert "only 0 in stock" in str(raised.value)


def test_receipts_count_towards_what_can_be_issued() -> None:
    _check(opening=5, received=10, issued=5, qty=10)
    with pytest.raises(ConflictError):
        _check(opening=5, received=10, issued=5, qty=11)


def test_the_product_is_locked_before_the_figures_are_read() -> None:
    """Without this, two transactions read the same stock and both write."""
    db = _check(opening=5, received=0, issued=0, qty=1)
    assert any("pg_advisory_xact_lock" in sql for sql in db.executed), (
        "the guard no longer serialises issues of the same product, so the race "
        "this case is about can still be lost"
    )


def test_quantities_arrive_as_text_from_the_json_bag() -> None:
    """The UI's record data is free-form JSON: "5" has to count as five."""
    with pytest.raises(ConflictError):
        _check(opening=5, received=0, issued=5, qty="5")


def test_a_row_that_cannot_move_stock_is_left_alone() -> None:
    """No product, or nothing to issue: there is nothing to refuse."""
    for data in ({"product": "", "qty": 5}, {"product": "QA Race Pen", "qty": 0},
                 {"product": "QA Race Pen", "qty": "oops"}):
        db = FakeSession(0, 0, 0)
        asyncio.run(records._assert_stock_available(db, school_id="school-1", data=data))
        assert db.executed == [], f"{data} should not even have taken the lock"


def test_both_ways_in_are_guarded() -> None:
    """Creating an issue and editing one upwards can each take stock negative."""
    source = (_HERE.parents[1] / "app" / "api" / "routes" / "records.py").read_text()
    create = source[source.index("async def create_record(") : source.index("async def update_record(")]
    update = source[source.index("async def update_record(") :]
    for name, block in (("create_record", create), ("update_record", update)):
        assert "_assert_stock_available(" in block, f"{name} no longer checks the stock"
        # The school's and the Student Store's issue modules (sheet round 11, BUG-152).
        assert "_norm(module) in _BOOK_OF_OUT" in block, f"{name} no longer limits the check to stock-outs"
    assert "exclude_id=row.id" in update, (
        "an edited issue must not be counted against itself, or raising 1 to 2 "
        "would be measured as if 3 had gone out"
    )
