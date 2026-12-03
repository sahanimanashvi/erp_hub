"""INV-053 — a product re-created under a deleted one's name starts from zero.

Movements find their product by name, so "QA Ghost" created with Opening 0 read
In Stock 5 from the old product's receipt. Deleting a product now retires its
movements: they stay in the register and count for nothing.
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
INVENTORY_TS = _HERE.parents[3] / "frontend" / "website" / "portals" / "principal" / "lib" / "inventory.ts"


class FakeMovement:
    def __init__(self, data: dict) -> None:
        self.data = data


class FakeResult:
    def __init__(self, rows: list[FakeMovement]) -> None:
        self._rows = rows

    def scalars(self):
        return self._rows


class FakeSession:
    def __init__(self, movements: list[FakeMovement], twins: int = 0) -> None:
        self._movements = movements
        self._twins = twins
        self.queries = 0

    async def scalar(self, statement):  # noqa: ANN001
        return self._twins

    async def execute(self, statement):  # noqa: ANN001
        self.queries += 1
        return FakeResult(self._movements)


def _retire(movements: list[FakeMovement], product: dict | None, twins: int = 0) -> FakeSession:
    db = FakeSession(movements, twins)
    asyncio.run(records._retire_movements(db, school_id="s1", product_id="p1", product=product))
    return db


def test_inv_053_a_deleted_products_movements_are_retired_and_kept() -> None:
    receipt = FakeMovement({"product": "QA Ghost", "qty": 5, "mode": "Purchase"})
    _retire([receipt], {"name": "QA Ghost"})
    assert receipt.data == {"product": "QA Ghost", "qty": 5, "mode": "Purchase", "retired": True}


def test_inv_053_a_product_sharing_the_name_keeps_the_book() -> None:
    receipt = FakeMovement({"product": "QA Ghost", "qty": 5})
    db = _retire([receipt], {"name": "QA Ghost"}, twins=1)
    assert "retired" not in receipt.data
    assert db.queries == 0


def test_inv_053_a_product_with_no_name_touches_nothing() -> None:
    for product in ({"name": ""}, {}, None):
        assert _retire([], product).queries == 0


def test_inv_053_both_ways_of_deleting_retire_the_book() -> None:
    source = RECORDS_PY.read_text()
    assert source.count("await _retire_movements(") == 2


def test_inv_053_retired_rows_count_for_nothing() -> None:
    source = RECORDS_PY.read_text()
    block = source[source.index("async def _sum_qty(") : source.index("async def _assert_stock_available(")]
    assert 'ModuleRecord.data["retired"].astext.is_distinct_from("true")' in block
    assert INVENTORY_TS.read_text().count("if (r.data.retired) continue;") == 2


def test_inv_053_the_product_page_rereads_the_stock_book_after_a_delete() -> None:
    source = INVENTORY_TS.read_text()
    block = source[source.index("const removeProduct = ") : source.index("const products = useMemo")]
    assert "INV_STOCK_IN_MODULE, INV_STOCK_OUT_MODULE" in block and "invalidateQueries" in block
    assert "productStore: { ...productsQ, remove: removeProduct }" in source
