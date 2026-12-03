"""QA fixtures for Finance, Product Inventory / Rate Plan and the Library
out-of-stock case (group L, TC-FIN-001..013, TC-INV-001..011, TC-OPS-007).

Everything is prefixed ``QA-`` and looked up before insert, so re-running adds
nothing and overwrites nothing the school entered itself.

Finance (``module_records``: fin-account / fin-head / fin-income / fin-expense /
fin-transfer — the stores ``lib/finance-ledger.ts`` reads):

* three accounts with known opening balances, two heads, two incomes, two
  expenses and one transfer, all dated August 2026, so the arithmetic the
  reports quote can be checked against a figure worked out by hand:

    QA-Cash Box      100000 + 20000 - 5000 + 10000 = 125000
    QA-SBI Current   250000 + 35000 - 12000 - 10000 = 263000
    QA-UPI Wallet         0
    P&L 2026-08-01..31   income 55000, expense 17000, net 38000

Inventory (``inv-category`` / ``inv-product`` / ``inv-stock-in`` /
``inv-stock-out`` / ``inv-store`` / ``inv-unit`` / ``inv-supplier``, plus
``rate-plans`` and ``tax-rules``):

* two categories, two products with opening quantities, one receipt and one
  issue, so Product Stock has a balance to be right about:

    QA-Notebook A5   opening 100 + in 40 - out 15 = 125
    QA-House Tie     opening 20

Library (``library_books``): ``QA-Single Copy Handbook`` has exactly ONE copy,
which is what makes "issue all copies, then one more" a one-step test.
"""
from __future__ import annotations

import json

import psycopg

SCHOOL = None  # set per call

# ---------------------------------------------------------------- finance ----
ACCOUNTS = [
    {"name": "QA-Cash Box", "type": "Cash", "balance": 100000, "startDate": "2026-04-01", "enabled": True},
    {"name": "QA-SBI Current", "type": "Bank", "balance": 250000, "startDate": "2026-04-01", "enabled": True},
    {"name": "QA-UPI Wallet", "type": "E-Wallet", "balance": 0, "startDate": "2026-04-01", "enabled": True},
]
HEADS = [
    {"name": "QA-Tuition Income", "type": "Income", "createDate": "2026-04-01", "enabled": True},
    {"name": "QA-Utilities", "type": "Expense", "createDate": "2026-04-01", "enabled": True},
]
INCOMES = [
    {"qaKey": "QA-INC-1", "head": "QA-Tuition Income", "from": "QA-Tuition Income", "account": "QA-Cash Box",
     "amount": 20000, "date": "2026-08-05", "remarks": "QA seed — August tuition, cash"},
    {"qaKey": "QA-INC-2", "head": "QA-Tuition Income", "from": "QA-Tuition Income", "account": "QA-SBI Current",
     "amount": 35000, "date": "2026-08-12", "remarks": "QA seed — August tuition, bank"},
]
EXPENSES = [
    {"qaKey": "QA-EXP-1", "voucherNo": 1001, "head": "QA-Utilities", "for": "QA-Utilities", "account": "QA-Cash Box",
     "amount": 5000, "date": "2026-08-07", "remarks": "QA seed — electricity"},
    {"qaKey": "QA-EXP-2", "voucherNo": 1002, "head": "QA-Utilities", "for": "QA-Utilities", "account": "QA-SBI Current",
     "amount": 12000, "date": "2026-08-20", "remarks": "QA seed — water and sanitation"},
]
TRANSFERS = [
    {"qaKey": "QA-TRF-1", "amount": 10000, "from": "QA-SBI Current", "to": "QA-Cash Box",
     "createDate": "2026-08-25", "valueDate": "2026-08-25", "remarks": "QA seed — cash float top-up"},
]

# -------------------------------------------------------------- inventory ----
CATEGORIES = [
    {"name": "QA-Stationery", "parent": "BOOK", "description": "QA seed — paper goods", "enabled": True,
     "code": "QASTAT", "store": "QA-Main Store"},
    {"name": "QA-Uniform", "parent": "CLOTH", "description": "QA seed — uniform items", "enabled": True,
     "code": "QAUNI", "store": "QA-Main Store"},
]
PRODUCTS = [
    {"name": "QA-Notebook A5", "code": "QA-NB-A5", "category": "QA-Stationery", "parentCategory": "QA-Stationery",
     "unit": "Piece", "mrp": 50, "rate": 45, "opening": 100, "enabled": True},
    {"name": "QA-House Tie", "code": "QA-TIE", "category": "QA-Uniform", "parentCategory": "QA-Uniform",
     "unit": "Piece", "mrp": 160, "rate": 140, "opening": 20, "enabled": True},
]
STOCK_IN = [
    {"qaKey": "QA-IN-1", "product": "QA-Notebook A5", "category": "QA-Stationery", "qty": 40, "mode": "PURCHASE",
     "orderId": "QA-PO-1", "description": "QA seed — opening purchase", "date": "2026-08-10T09:00:00Z"},
]
STOCK_OUT = [
    {"qaKey": "QA-OUT-1", "product": "QA-Notebook A5", "category": "QA-Stationery", "qty": 15, "mode": "SALE",
     "orderId": "QA-SO-1", "description": "QA seed — sold at the school store", "date": "2026-08-18T09:00:00Z"},
]
STORES = [{"name": "QA-Main Store", "location": "QA seed — Ground Floor, Admin Block"}]
UNITS = [{"name": "QA-Piece", "code": "QAPCS"}]
SUPPLIERS = [{"name": "QA-Sharma Stationers", "contact": "+91 98200 11223", "category": "QA-Stationery"}]
RATE_PLANS = [{"name": "QA-Stationery Pack", "amount": 500, "frequency": "Monthly", "tax": 18,
               "status": "Active", "description": "QA seed — bundled stationery"}]
TAX_RULES = [{"name": "QA-GST", "rate": 18, "appliesTo": "All Plans", "status": "Active"}]

# ---------------------------------------------------------------- library ----
BOOKS = [
    # One copy only — issuing it leaves the title out of stock immediately.
    {"title": "QA-Single Copy Handbook", "author": "QA Fixtures", "isbn": "QA-LIB-0001",
     "category": "Reference", "total_copies": 1},
    {"title": "QA-Library Classics", "author": "QA Fixtures", "isbn": "QA-LIB-0002",
     "category": "Fiction", "total_copies": 3},
]


def _record(cur, school_id: str, module: str, key_field: str, data: dict) -> None:
    """Insert one module record unless a row of that module already carries the
    same value in ``key_field`` (so re-running never duplicates)."""
    cur.execute(
        "SELECT id FROM module_records WHERE school_id = %s AND module = %s AND data->>%s = %s",
        (school_id, module, key_field, str(data[key_field])),
    )
    if cur.fetchone():
        return
    cur.execute(
        "INSERT INTO module_records (school_id, module, data) VALUES (%s, %s, %s::jsonb)",
        (school_id, module, json.dumps(data)),
    )


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        for row in ACCOUNTS:
            _record(cur, school_id, "fin-account", "name", row)
        for row in HEADS:
            _record(cur, school_id, "fin-head", "name", row)
        for row in INCOMES:
            _record(cur, school_id, "fin-income", "qaKey", row)
        for row in EXPENSES:
            _record(cur, school_id, "fin-expense", "qaKey", row)
        for row in TRANSFERS:
            _record(cur, school_id, "fin-transfer", "qaKey", row)

        for row in CATEGORIES:
            _record(cur, school_id, "inv-category", "name", row)
        for row in PRODUCTS:
            _record(cur, school_id, "inv-product", "name", row)
        for row in STOCK_IN:
            _record(cur, school_id, "inv-stock-in", "qaKey", row)
        for row in STOCK_OUT:
            _record(cur, school_id, "inv-stock-out", "qaKey", row)
        for row in STORES:
            _record(cur, school_id, "inv-store", "name", row)
        for row in UNITS:
            _record(cur, school_id, "inv-unit", "name", row)
        for row in SUPPLIERS:
            _record(cur, school_id, "inv-supplier", "name", row)
        for row in RATE_PLANS:
            _record(cur, school_id, "rate-plans", "name", row)
        for row in TAX_RULES:
            _record(cur, school_id, "tax-rules", "name", row)

        for b in BOOKS:
            cur.execute(
                "SELECT id, total_copies FROM library_books WHERE school_id = %s AND title = %s",
                (school_id, b["title"]),
            )
            if cur.fetchone():
                continue
            cur.execute(
                "INSERT INTO library_books (school_id, title, author, isbn, category, total_copies, available_copies)"
                " VALUES (%s, %s, %s, %s, %s, %s, %s)",
                (school_id, b["title"], b["author"], b["isbn"], b["category"], b["total_copies"], b["total_copies"]),
            )
