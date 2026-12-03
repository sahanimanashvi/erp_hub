"""Sheet round 11, Inventory & Store, BUG-146 to BUG-152 (the API's half).

- BUG-146: a purchase order holds several items (``items``), each held to the
  quantity / unit cost rules a one-item order was.
- BUG-147: Draft / Pending Approval / Approved / Partially Received / Completed /
  Cancelled, with payment as its own ``payment_status``; the old Ordered /
  Received / Paid still save (the Android app sends them) and read as Approved /
  Completed / Completed.
- BUG-148: an expected delivery in the past is refused (422).
- BUG-152: goods received against an approved order become Product Inventory In
  rows; the Student Store has its own products and stock book, and a store order
  delivered to a student is an OUT of it (a RETURN when taken back).
"""

from __future__ import annotations

import asyncio
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from skolar_common.exceptions import AppError, ConflictError  # noqa: E402

from app import record_rules  # noqa: E402
from app.api.routes import records  # noqa: E402
from app.record_rules import check, check_purchase_order, po_ref, po_status  # noqa: E402

NOW = datetime(2026, 11, 28, 10, 0)
SOON = (NOW.date() + timedelta(days=5)).isoformat()


def line(product="A4 Paper", quantity=10, unit_cost=250, received=0, id_="l1", **kw):
    return {"id": id_, "product": product, "quantity": quantity, "unit_cost": unit_cost, "received": received,
            "tax_rule": "GST (18%)", "tax_rate": 18, **kw}


def po(**kw):
    base = {"vendor": "City Stationers", "item": "A4 Paper", "status": "Draft", "payment_status": "Unpaid",
            "expected_date": SOON, "items": [line(), line("Whiteboard Marker", 5, 40, id_="l2")]}
    return {**base, **kw}


# ---- BUG-146 ------------------------------------------------------------------

def test_bug146_an_order_with_several_items_saves():
    check_purchase_order(po(), creating=True, now=NOW)


@pytest.mark.parametrize("bad", [
    [], [line(quantity=0)], [line(quantity=2.5)], [line(unit_cost=-1)], [line(unit_cost=None)],
    [line(product="@@@")], [line(tax_rate=180)], ["A4 Paper"],
])
def test_bug146_each_line_is_held_to_the_rules(bad):
    with pytest.raises(AppError):
        check_purchase_order(po(items=bad), creating=True, now=NOW)


def test_bug146_at_most_fifty_lines():
    with pytest.raises(AppError):
        check_purchase_order(po(items=[line(f"Item {chr(65 + i % 26)}{i}", id_=str(i)) for i in range(51)]),
                             creating=True, now=NOW)


def test_bug146_an_old_one_item_order_still_saves():
    check_purchase_order({"vendor": "City Stationers", "item": "Chalk", "quantity": 3, "unit_cost": 5,
                          "status": "Ordered"}, creating=True, now=NOW)


# ---- BUG-147 ------------------------------------------------------------------

@pytest.mark.parametrize("status", [*record_rules.PO_STATUSES, "Ordered", "Received", "Paid"])
def test_bug147_the_new_statuses_and_the_old_ones_save(status):
    check_purchase_order(po(status=status), creating=True, now=NOW)


def test_bug147_other_statuses_and_payment_statuses_are_refused():
    with pytest.raises(AppError):
        check_purchase_order(po(status="Lost"), creating=True, now=NOW)
    with pytest.raises(AppError):
        check_purchase_order(po(payment_status="Half"), creating=True, now=NOW)
    for p in record_rules.PO_PAYMENT_STATUSES:
        check_purchase_order(po(payment_status=p), creating=True, now=NOW)


def test_bug147_old_statuses_read_as_the_new_ones():
    assert po_status({"status": "Ordered"}) == "Approved"
    assert po_status({"status": "Received"}) == "Completed"
    assert po_status({"status": "Paid"}) == "Completed"
    assert po_status({"status": "Cancelled"}) == "Cancelled"


# ---- BUG-148 ------------------------------------------------------------------

def test_bug148_a_past_delivery_date_is_refused():
    with pytest.raises(AppError, match="cannot be in the past"):
        check_purchase_order(po(expected_date=(NOW.date() - timedelta(days=1)).isoformat()), creating=True, now=NOW)
    check_purchase_order(po(expected_date=NOW.date().isoformat()), creating=True, now=NOW)


# ---- Receiving (BUG-147 / BUG-152) ---------------------------------------------

def test_goods_are_received_only_on_an_approved_order():
    before = po(status="Draft")
    with pytest.raises(AppError, match="approved"):
        check("purchase-orders", {**before, "items": [line(received=4), before["items"][1]]}, creating=False, before=before)
    before = po(status="Approved")
    check("purchase-orders", {**before, "status": "Partially Received", "items": [line(received=4), before["items"][1]]},
          creating=False, before=before)


def test_received_never_exceeds_ordered_never_goes_down_and_not_on_create():
    before = po(status="Partially Received", items=[line(received=4)])
    with pytest.raises(AppError, match="more than ordered"):
        check("purchase-orders", {**before, "items": [line(received=11)]}, creating=False, before=before)
    with pytest.raises(AppError, match="cannot go down"):
        check("purchase-orders", {**before, "items": [line(received=3)]}, creating=False, before=before)
    with pytest.raises(AppError, match="removed or changed"):
        check("purchase-orders", {**before, "items": [line("Chalk", received=4)]}, creating=False, before=before)
    with pytest.raises(AppError, match="back to Draft"):
        check("purchase-orders", {**before, "status": "Draft"}, creating=False, before=before)
    with pytest.raises(AppError, match="Save the purchase order first"):
        check_purchase_order(po(status="Approved", items=[line(received=2)]), creating=True, now=NOW)


def test_an_old_ordered_order_can_be_received_into_lines():
    before = {"vendor": "City Stationers", "item": "A4 Paper", "quantity": 10, "unit_cost": 250, "status": "Ordered"}
    after = {**before, "status": "Completed", "items": [line(id_="#0", received=10)]}
    check("purchase-orders", after, creating=False, before=before)


def test_po_ref_is_the_ids_first_eight_hex():
    assert po_ref("0a1b2c3d-4e5f-6789-abcd-ef0123456789") == "PO-0A1B2C3D"


# ---- Student store -------------------------------------------------------------

def test_store_products_are_named_priced_and_one_per_name():
    check("inv-store-product", {"name": "School Diary", "price": 120, "opening": 50}, creating=True)
    for bad in ({"name": "@@", "price": 1}, {"name": "School Diary"}, {"name": "School Diary", "price": -5},
                {"name": "School Diary", "price": 5, "opening": 1.5}):
        with pytest.raises(AppError):
            check("inv-store-product", bad, creating=True)
    with pytest.raises(AppError, match="already a store product"):
        record_rules.check_against_others("inv-store-product", {"name": "school  diary"}, [{"name": "School Diary"}], changed=None)


def test_store_orders_hold_quantity_status_and_a_delivered_item():
    check("orders", {"student": "Aarav Sharma", "item": "School Diary", "quantity": 2, "amount": 240, "status": "Pending"}, creating=True)
    for bad in ({"quantity": 0}, {"amount": -50}, {"status": "Shipped"}):
        with pytest.raises(AppError):
            check("orders", {"student": "Aarav Sharma", "item": "School Diary", "quantity": 1, "amount": 1, **bad}, creating=True)
    before = {"student": "Aarav Sharma", "item": "School Diary", "product": "School Diary", "quantity": 2, "status": "Delivered"}
    with pytest.raises(AppError, match="delivered order keeps"):
        check("orders", {**before, "quantity": 3}, creating=False, before=before)
    check("orders", {**before, "status": "Cancelled"}, creating=False, before=before)


# ---- records.py: the stock the two flows move ---------------------------------

class _Result:
    def __init__(self, row):
        self._row = row

    def scalar_one_or_none(self):
        return self._row


class _Row:
    def __init__(self, data):
        self.data = data


class FakeDb:
    """`execute` answers a product lookup (or the advisory lock); `scalar` the stock sums."""

    def __init__(self, products: dict[str, dict], sums=(0, 0, 0)):
        self.products = products
        self.sums = list(sums)
        self.added: list = []

    async def execute(self, statement, params=None):  # noqa: ANN001
        values = set(statement.compile().params.values()) if hasattr(statement, "compile") and params is None else set()
        for name, data in self.products.items():
            if name in values:
                return _Result(_Row(data))
        return _Result(None)

    async def scalar(self, statement):  # noqa: ANN001
        return self.sums.pop(0)

    def add(self, row):
        self.added.append(row)


def test_received_goods_become_product_inventory_in():
    db = FakeDb({"A4 Paper": {"name": "A4 Paper", "category": "Stationery"}})
    before = po(status="Approved")
    after = {**before, "items": [line(received=4), {**before["items"][1], "received": 5}]}
    asyncio.run(records._receive_purchase_order(db, school_id="s1", order_id="0a1b2c3d-0000", before=before,
                                                after=after, user_id="u1"))
    # Whiteboard Marker is not one of the school's products: no stock book to go into.
    assert [(r.module, r.data["product"], r.data["qty"], r.data["mode"], r.data["orderId"]) for r in db.added] == [
        ("inv-stock-in", "A4 Paper", 4, "PURCHASE", "PO-0A1B2C3D")]
    assert db.added[0].data["category"] == "Stationery"


def test_a_delivered_store_order_leaves_the_store_and_a_cancelled_one_comes_back():
    order = {"student": "Aarav Sharma", "admission_no": "GV-101", "product": "School Diary", "item": "School Diary",
             "quantity": 2, "status": "Paid"}
    db = FakeDb({"School Diary": {"name": "School Diary", "category": "Books"}}, sums=(10, 0, 0))
    asyncio.run(records._issue_store_order(db, school_id="s1", order_id="o1", before=order,
                                           after={**order, "status": "Delivered"}, user_id="u1"))
    assert [(r.module, r.data["qty"], r.data["mode"]) for r in db.added] == [("inv-store-stock-out", 2.0, "ORDER")]
    assert "Aarav Sharma (GV-101)" in db.added[0].data["description"]

    db = FakeDb({"School Diary": {"name": "School Diary"}})
    delivered = {**order, "status": "Delivered"}
    asyncio.run(records._issue_store_order(db, school_id="s1", order_id="o1", before=delivered,
                                           after={**delivered, "status": "Cancelled"}, user_id="u1"))
    assert [(r.module, r.data["mode"]) for r in db.added] == [("inv-store-stock-in", "RETURN")]


def test_a_store_delivery_the_shelf_cannot_cover_is_refused():
    order = {"student": "Aarav Sharma", "product": "School Diary", "quantity": 5, "status": "Paid"}
    db = FakeDb({"School Diary": {"name": "School Diary"}}, sums=(3, 0, 0))
    with pytest.raises(ConflictError, match="only 3 in stock"):
        asyncio.run(records._issue_store_order(db, school_id="s1", order_id="o1", before=order,
                                               after={**order, "status": "Delivered"}, user_id="u1"))
    assert db.added == []


def test_an_order_for_an_item_that_is_not_a_store_product_moves_no_stock():
    order = {"student": "Aarav Sharma", "item": "Uniform", "quantity": 1, "status": "Paid"}
    db = FakeDb({})
    asyncio.run(records._issue_store_order(db, school_id="s1", order_id="o1", before=order,
                                           after={**order, "status": "Delivered"}, user_id="u1"))
    assert db.added == []


def test_the_store_book_is_separate_from_school_inventory():
    assert records.STORE_BOOK == ("inv-store-product", "inv-store-stock-in", "inv-store-stock-out")
    assert not set(records.STORE_BOOK) & set(records.SCHOOL_BOOK)
    source = (_HERE.parents[1] / "app" / "api" / "routes" / "records.py").read_text()
    update = source[source.index("async def update_record("):]
    assert "_receive_purchase_order(" in update and "_issue_store_order(" in update
