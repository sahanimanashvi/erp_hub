"""INV-116: the Inventory Reports read the school's stock and purchase orders.

They used to be representative: four tiles of numbers seeded by the report key,
so a school with 8 products read "Items 2", with CSV and Schedule live on it.
The rows here have the shapes the portal writes to the record store.
"""

from __future__ import annotations

import pytest
from app.reports import engine
from app.reports.catalog import get_report

PRODUCTS = [
    {"name": "Notebook", "category": "Stationery", "opening": 10, "rate": 50},
    {"name": "Pen", "category": "Stationery", "opening": "0", "rate": 10},
    {"name": "Tie", "category": "Uniform", "rate": 100},
    {"name": "", "category": "dropped: no name"},
]
STOCK_IN = [{"product": "Notebook", "qty": 5}, {"product": "Pen", "qty": 2},
            {"product": "Notebook", "qty": 100, "retired": True}]
STOCK_OUT = [
    {"product": "Notebook", "category": "Stationery", "qty": 3, "mode": "Issue", "date": "2026-10-26"},
    {"product": "Pen", "category": "Stationery", "qty": 7, "mode": "Issue", "date": "2026-10-27"},
]
ORDERS = [
    {"vendor": "City", "item": "Notebook", "quantity": 10, "subtotal": 500, "tax_amount": 90, "total": 590,
     "status": "Ordered"},
    {"vendor": "City", "item": "Pen", "quantity": 4, "subtotal": 40, "tax_amount": 0, "total": 40, "status": "Paid"},
    {"vendor": "Metro", "item": "Chalk"},
]
RECORDS = {"inv-product": PRODUCTS, "inv-stock-in": STOCK_IN, "inv-stock-out": STOCK_OUT, "purchase-orders": ORDERS}


class _Settings:
    tenancy_service_url = erp_service_url = lms_service_url = "http://x"
    payment_service_url = comm_service_url = ai_service_url = "http://x"


async def _run(key: str) -> dict:
    return await engine.generate(
        None, _Settings(), report=get_report(key), token="t", school_id="sch1", filters={}, generated_by="pr",
    )


@pytest.fixture(autouse=True)
def _stub(monkeypatch):
    async def fake_get(client, url, token, params=None):
        if "/erp/records/" in url:
            return [{"id": str(i), "data": d} for i, d in enumerate(RECORDS[url.rsplit("/", 1)[1]])]
        return {"items": [], "total": 0}

    async def fake_counts(client, settings, token):
        return {"students": 300, "staff": 0, "classes": 0, "courses": 0}

    monkeypatch.setattr(engine, "_get", fake_get)
    monkeypatch.setattr(engine, "enrollment_counts", fake_counts)


def _cards(result: dict) -> dict:
    return {c["label"]: c["value"] for c in result["summary"]}


async def test_inv_116_stock_report_matches_product_stock():
    result = await _run("inventory.stock")
    assert result["live"] is True
    assert _cards(result) == {"Items": 3, "Low Stock": 2, "Issued": 10.0, "Value": "₹600"}
    by_name = {r["product"]: r for r in result["rows"]}
    assert (by_name["Notebook"]["available"], by_name["Pen"]["available"], by_name["Tie"]["available"]) == (12, -5, 0)
    assert by_name["Notebook"]["value"] == 600
    assert by_name["Pen"]["value"] == 0


async def test_inv_116_low_stock_lists_what_has_none_left():
    result = await _run("inventory.low_stock")
    assert result["live"] is True
    assert {r["product"] for r in result["rows"]} == {"Pen", "Tie"}


async def test_inv_116_issued_items_lists_the_movements():
    result = await _run("inventory.issued_items")
    assert result["live"] is True
    assert [(r["product"], r["qty"], r["date"]) for r in result["rows"]] == [
        ("Notebook", 3, "2026-10-26"), ("Pen", 7, "2026-10-27"),
    ]


async def test_inv_116_procurement_matches_purchase_orders():
    result = await _run("inventory.procurement")
    assert result["live"] is True
    assert _cards(result) == {"Purchase Orders": 3, "Total Spend": "₹630", "Tax Charged": "₹90", "Awaiting Delivery": 1}
    assert [r["vendor"] for r in result["rows"]] == ["City", "City", "Metro"]


@pytest.mark.parametrize("key", ["inventory.stock", "inventory.low_stock", "inventory.issued_items",
                                 "inventory.procurement"])
async def test_inv_116_an_unreadable_store_is_not_reported_as_zero(key, monkeypatch):
    async def down(client, url, token, params=None):
        return None

    monkeypatch.setattr(engine, "_get", down)
    result = await _run(key)
    assert result["live"] is False
    assert all(c["value"] == "—" for c in result["summary"])
