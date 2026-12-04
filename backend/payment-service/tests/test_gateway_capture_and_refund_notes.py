"""Only captured Razorpay money is credited, and refunds and disputes are noted.

Security review 2026-12, payments:

1. gateway.PAID_STATUSES held "authorized" as well as "captured", and orders
   were opened without ``payment_capture``, while nothing ever captured a
   payment. An authorised payment is only a hold: Razorpay releases an
   uncaptured one back to the payer after a few days. So /verify could mark an
   invoice paid with money that later went back. Orders now capture
   automatically, and an authorised payment is pending, not paid.
2. The webhook ignored every event but payment.captured, so a refund made from
   the Razorpay dashboard or a chargeback never reached the school. Those now go
   into the school's audit trail against the receipt.

Reuses the in-memory world of test_gateway_payment_binding.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import sys
import types
import uuid
from decimal import Decimal
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import gateway  # noqa: E402
from app.api.routes import payments  # noqa: E402
from tests.test_gateway_payment_binding import (  # noqa: E402, F401 - world is a fixture
    KEY,
    WEBHOOK_SECRET,
    _live,
    _mode,
    _Request,
    _sig,
    _verify,
    world,
)


def test_orders_are_opened_with_automatic_capture(monkeypatch):
    sent = {}

    class _Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return {"id": "order_AUTOCAPTURE01"}

    class _Client:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def post(self, url, *, auth, json):
            sent.update(url=url, json=json)
            return _Resp()

    monkeypatch.setattr(gateway, "_settings", _live)
    monkeypatch.setattr(gateway.httpx, "AsyncClient", _Client)
    order = asyncio.run(gateway.create_order(amount=Decimal("1500"), receipt="inv-1", notes={}))
    assert order.order_id == "order_AUTOCAPTURE01" and order.key_id == KEY
    assert sent["json"]["payment_capture"] == 1 and sent["json"]["amount"] == 150000


def test_an_authorised_payment_is_not_paid():
    assert "authorized" not in gateway.PAID_STATUSES
    assert "captured" in gateway.PAID_STATUSES


def test_verify_leaves_an_authorised_payment_pending(world, monkeypatch):
    _mode(monkeypatch, "live")
    inv = world.invoice("800.00")
    order = world.order(inv, "800.00")
    pid = world.captured(order, status="authorized")
    with pytest.raises(payments.GatewayUnconfirmed):
        _verify(world, inv, order.order_id, pid, _sig(order.order_id, pid))
    assert inv.amount_paid == 0 and inv.status == "pending" and world.payments == []
    # Once Razorpay has captured it, the same verify credits it.
    world.razorpay[pid].status = "captured"
    out = _verify(world, inv, order.order_id, pid, _sig(order.order_id, pid))
    assert Decimal(out.amount) == Decimal("800.00") and inv.status == "paid"


# --------------------------------------------------------------------------- refund / dispute webhooks


def _send(event: str, *, payment_id: str, order_id: str, paise: int, extra: dict | None = None) -> dict:
    payload = {"payment": {"entity": {"id": payment_id, "order_id": order_id, "amount": paise,
                                      "currency": "INR", "status": "refunded"}}}
    payload.update(extra or {})
    raw = json.dumps({"event": event, "payload": payload}).encode()
    sig = hmac.new(WEBHOOK_SECRET.encode(), raw, hashlib.sha256).hexdigest()
    return asyncio.run(payments.razorpay_webhook(_Request(raw), x_razorpay_signature=sig))


@pytest.fixture
def trail(monkeypatch):
    written: list[dict] = []

    async def audit(_db, **kw):
        written.append(kw)

    monkeypatch.setattr(payments, "record_audit", audit)
    return written


def _paid(world):
    """An invoice paid online through the webhook, as it is in production."""
    inv = world.invoice("1200.00")
    order = world.order(inv, "1200.00")
    pid = world.captured(order)
    raw = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": {
        "id": pid, "order_id": order.order_id, "amount": 120000, "currency": "INR", "status": "captured"}}}}).encode()
    sig = hmac.new(WEBHOOK_SECRET.encode(), raw, hashlib.sha256).hexdigest()
    asyncio.run(payments.razorpay_webhook(_Request(raw), x_razorpay_signature=sig))
    assert inv.status == "paid" and len(world.payments) == 1
    return inv, order, pid


def test_a_razorpay_refund_reaches_the_schools_audit_trail(world, trail):
    inv, order, pid = _paid(world)
    trail.clear()
    out = _send("refund.processed", payment_id=pid, order_id=order.order_id, paise=120000,
                extra={"refund": {"entity": {"id": "rfnd_ABC123", "amount": 50000, "payment_id": pid}}})
    assert out.get("noted") == "refund.processed"
    assert len(trail) == 1
    entry = trail[0]
    assert str(entry["school_id"]) == str(order.school_id)
    assert entry["action"] == "fee.gateway_refund" and entry["entity_id"] == world.payments[0].id
    assert "500" in entry["summary"] and "rfnd_ABC123" in entry["summary"]
    # Noted, not applied: the office decides what the refund means for the bill.
    assert inv.amount_paid == Decimal("1200.00") and world.payments[0].status == "success"


def test_a_chargeback_reaches_the_schools_audit_trail(world, trail):
    _inv, order, pid = _paid(world)
    trail.clear()
    _send("payment.dispute.created", payment_id=pid, order_id=order.order_id, paise=120000,
          extra={"dispute": {"entity": {"id": "disp_XYZ789", "amount": 120000, "payment_id": pid,
                                        "reason_description": "Goods not received"}}})
    assert [t["action"] for t in trail] == ["fee.gateway_dispute"]
    assert "disp_XYZ789" in trail[0]["summary"] and "Goods not received" in trail[0]["summary"]


def test_a_refund_for_an_order_we_never_opened_is_ignored(world, trail):
    out = _send("refund.processed", payment_id="pay_" + uuid.uuid4().hex[:14],
                order_id="order_" + uuid.uuid4().hex[:14], paise=100,
                extra={"refund": {"entity": {"id": "rfnd_1", "amount": 100}}})
    assert out.get("ignored") and trail == []


def test_refund_and_dispute_fields_are_parsed():
    raw = json.dumps({"event": "refund.processed", "payload": {
        "refund": {"entity": {"id": "rfnd_9", "amount": 2550, "payment_id": "pay_FROMREFUND1"}},
    }}).encode()
    evt = gateway.parse_webhook(raw)
    assert (evt["refund_id"], evt["refund_amount"], evt["payment_id"]) == ("rfnd_9", Decimal("25.50"), "pay_FROMREFUND1")
    assert types.SimpleNamespace(**evt).dispute_id == ""
