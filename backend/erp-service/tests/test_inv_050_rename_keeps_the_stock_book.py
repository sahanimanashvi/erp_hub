"""INV-050 — a renamed product keeps its stock book.

"QA Notebook A4" had Opening 20, In 90, Out 74, Available 36. Renaming it to
"QA Notebook A4 Ruled" left all of that behind: Product Stock showed the new
name with In 0, Out 0 and Available 20, the product list said In Stock 20, and
the transaction register went on listing every movement under a product name
that no longer existed. Renaming it back reunited them, which is what proved the
link was the name.

A movement names its product as text - the stock book is `{product, qty, …}`
JSON in the same generic record store - so the product row and its history were
only ever joined by that string. Renaming the product now carries the movements
with it, in the same transaction, so the two are never out of step.

Keyed on the name rather than on the product's id because that is how the rows
were written: giving movements an id instead would mean migrating every row a
school already has, and the screens that read them.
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

from app.api.routes import records  # noqa: E402

RECORDS_PY = _HERE.parents[1] / "app" / "api" / "routes" / "records.py"


class FakeMovement:
    def __init__(self, module: str, data: dict) -> None:
        self.module = module
        self.data = data


class FakeResult:
    def __init__(self, rows: list[FakeMovement]) -> None:
        self._rows = rows

    def scalars(self):
        return self._rows


class FakeSession:
    """Hands back the movements of whichever module is being asked for."""

    def __init__(self, movements: list[FakeMovement]) -> None:
        self._movements = movements
        self.queries = 0

    async def execute(self, statement):  # noqa: ANN001
        self.queries += 1
        sql = str(statement)
        module = records.STOCK_IN_MODULE if records.STOCK_IN_MODULE in sql else None
        # The statement binds the module as a parameter, not inline, so hand
        # back everything and let the test assert on what was rewritten.
        del module
        return FakeResult(self._movements)


def _rename(movements: list[FakeMovement], old: str, new: str) -> FakeSession:
    db = FakeSession(movements)
    asyncio.run(
        records._rename_movements(db, school_id="school-1", old_name=old, new_name=new)
    )
    return db


def test_the_movements_follow_the_new_name() -> None:
    receipt = FakeMovement(records.STOCK_IN_MODULE, {"product": "QA Notebook A4", "qty": 90})
    issue = FakeMovement(records.STOCK_OUT_MODULE, {"product": "QA Notebook A4", "qty": 74})
    _rename([receipt, issue], "QA Notebook A4", "QA Notebook A4 Ruled")
    assert receipt.data["product"] == "QA Notebook A4 Ruled"
    assert issue.data["product"] == "QA Notebook A4 Ruled"


def test_the_rest_of_a_movement_is_untouched() -> None:
    """Only the product name moves: the quantity, date and reason are history."""
    issue = FakeMovement(
        records.STOCK_OUT_MODULE,
        {"product": "QA Notebook A4", "qty": 74, "mode": "SALE", "description": "classroom"},
    )
    _rename([issue], "QA Notebook A4", "QA Notebook A4 Ruled")
    assert issue.data == {
        "product": "QA Notebook A4 Ruled", "qty": 74, "mode": "SALE", "description": "classroom",
    }


def test_the_bag_is_replaced_rather_than_edited_in_place() -> None:
    """A JSONB column is only saved when the attribute is reassigned."""
    source = RECORDS_PY.read_text()
    block = source[source.index("async def _rename_movements(") : source.index("def _assert_may_read(")]
    assert 'movement.data = {**(movement.data or {}), "product": new_name}' in block, (
        "mutating the dict in place leaves SQLAlchemy unaware of the change, so "
        "the rename would appear to work and save nothing"
    )


def test_a_rename_that_is_not_one_touches_nothing() -> None:
    for old, new in (("QA Notebook A4", "QA Notebook A4"), ("", "QA New"), ("QA Old", "")):
        db = _rename([], old, new)
        assert db.queries == 0, f"{old!r} -> {new!r} should not have gone looking for movements"


def test_both_books_are_carried_over() -> None:
    block = RECORDS_PY.read_text()
    block = block[block.index("async def _rename_movements(") : block.index("def _assert_may_read(")]
    # Each book is (products, receipts, issues); the Student Store has one too
    # (sheet round 11, BUG-152), so the modules come from the book.
    assert "for module in book[1:]:" in block, (
        "receipts and issues both name the product, so both have to follow it"
    )
    assert "SCHOOL_BOOK = (PRODUCT_MODULE, STOCK_IN_MODULE, STOCK_OUT_MODULE)" in RECORDS_PY.read_text()


def test_only_a_product_rename_triggers_it() -> None:
    source = RECORDS_PY.read_text()
    update = source[source.index("async def update_record(") :]
    assert "_norm(module) in _BOOK_OF_PRODUCT" in update, (
        "the cascade has to be limited to product records - every other module "
        "in this store keeps its own meaning of `name`"
    )
    assert "_rename_movements(" in update, "update_record no longer carries the stock book over"
    assert 'old_name=str((row.data or {}).get("name") or "")' in update, (
        "the old name has to come from the row as it was, before the merge"
    )
