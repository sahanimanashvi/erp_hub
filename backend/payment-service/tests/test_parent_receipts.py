"""Parent BUG-051 to 053: a receipt is its own document, says how late it came,
and shows a transaction id a family can read."""

from __future__ import annotations

import inspect
import os
import sys
from datetime import date
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import fee_reports  # noqa: E402


def test_transaction_ids_read_as_one():
    assert fee_reports.transaction_label("sim_sim_order_41f2abc") == "Demo payment (no money moved)"
    assert fee_reports.transaction_label("pay_N9xYz") == "pay_N9xYz"
    assert fee_reports.transaction_label("  ") is None


def test_days_late():
    assert fee_reports.days_late(date(2026, 11, 10), date(2026, 11, 14)) == 4
    assert fee_reports.days_late(date(2026, 11, 10), date(2026, 11, 9)) == 0
    assert fee_reports.days_late(None, date(2026, 11, 9)) == 0


def test_a_receipt_is_its_own_document_and_only_for_its_family():
    paths = {r.path for r in fee_reports.router.routes}
    assert "/api/payments/receipts/{payment_id}/document" in paths
    assert "may_see_invoice" in inspect.getsource(fee_reports.receipt_document)
