"""Regressions for the 2026-10-19 ERP review (docs/erp-review/GAPS.md), payments."""

from __future__ import annotations

import os
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import fees  # noqa: E402
from app.schemas import PaymentOut  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402


# --- M2: every payment carries its receipt number --------------------------

def _payment(**kw):
    base = dict(id=str(uuid.uuid4()), invoice_id=str(uuid.uuid4()), amount=Decimal("100"), method="cash",
                reference=None, status="succeeded", paid_by=None, created_at=datetime.now(UTC))
    base.update(kw)
    return base


def test_m2_issued_receipt_number_is_returned():
    assert PaymentOut.model_validate(_payment(receipt_no="REC-2026-00001")).receipt_no == "REC-2026-00001"


def test_m2_older_payment_falls_back_to_the_derived_number():
    p = _payment(id="a1480dd3-caf3-4fdf-9a4e-000000000000")
    assert PaymentOut.model_validate(p).receipt_no == "RCP/A1480DD3"


# --- cancelling an invoice that has money on it is refused -----------------

async def test_part_paid_invoice_cannot_be_cancelled(monkeypatch):
    row = SimpleNamespace(status="partial", amount_paid=Decimal("100"))

    class _Repo:
        def __init__(self, db):
            pass

        async def get(self, _id):
            return row

        async def update(self, *a, **k):
            raise AssertionError("must not cancel")

    monkeypatch.setattr(fees, "InvoiceRepository", _Repo)
    with pytest.raises(AppError):
        await fees.cancel_invoice("x", _=None, db=None)


def test_m3_concession_register_and_decision_rules():
    import inspect

    from app.api.routes import fee_config as fc

    paths = {(r.path, tuple(sorted(r.methods))) for r in fc.router.routes}
    assert any(p.endswith("/student-concessions") and "GET" in m for p, m in paths)
    assert fc._DECISIONS == {"pending": {"approved", "rejected", "withdrawn"}, "approved": {"withdrawn"}}
    assert "_DECISIONS.get(row.status" in inspect.getsource(fc.decide_concession)


def test_sprint5_refund_steps_and_register():
    import inspect

    from app.api.routes import fee_config as fc

    # A paid refund is final and a rejected one is not reopened.
    assert fc._REFUND_STEPS == {"requested": {"approved", "rejected"}, "approved": {"paid", "rejected"}}
    assert "_REFUND_STEPS.get(row.status" in inspect.getsource(fc.decide_refund)
    # The register names the invoice and the student, and refuses a receipt from another invoice.
    assert "join(Invoice" in inspect.getsource(fc.list_refunds)
    assert "payment.invoice_id != invoice.id" in inspect.getsource(fc.request_refund)
