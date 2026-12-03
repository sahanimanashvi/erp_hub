"""The simulated provider can never record a real school's payment in production.

Parent BUG-047: "Pay" marked an invoice paid at once with no money moving,
because PAYMENT_PROVIDER defaults to "simulated" and production never set it.
"""

from __future__ import annotations

import asyncio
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

DEMO_ID = str(uuid.uuid4())


def _s(provider="simulated", env="production", schools="", key="", secret=""):
    return types.SimpleNamespace(payment_provider=provider, environment=env, simulated_payment_schools=schools,
                                 razorpay_key_id=key, razorpay_key_secret=secret)


def test_simulated_is_refused_for_a_real_school_in_production(monkeypatch):
    monkeypatch.setattr(gateway, "_settings", lambda: _s(schools="green-valley"))
    assert gateway.online_mode(school_id=str(uuid.uuid4()), school_slug="dps-noida") is None
    assert gateway.online_mode(school_id=DEMO_ID, school_slug="green-valley") == "demo"
    assert gateway.online_mode(school_id=DEMO_ID, school_slug=None) is None  # not named
    monkeypatch.setattr(gateway, "_settings", lambda: _s(schools=DEMO_ID))
    assert gateway.online_mode(school_id=DEMO_ID, school_slug="x") == "demo"


def test_simulated_is_fine_outside_production(monkeypatch):
    monkeypatch.setattr(gateway, "_settings", lambda: _s(env="development"))
    assert gateway.online_mode(school_id="any", school_slug="any") == "demo"


def test_razorpay_needs_its_keys(monkeypatch):
    monkeypatch.setattr(gateway, "_settings", lambda: _s(provider="razorpay"))
    assert gateway.online_mode(school_id="a", school_slug="a") is None
    monkeypatch.setattr(gateway, "_settings", lambda: _s(provider="razorpay", key="rzp_k", secret="s"))
    assert gateway.online_mode(school_id="a", school_slug="a") == "live"


class _Inv:
    id = uuid.uuid4()
    amount = Decimal("500")
    amount_paid = Decimal("0")
    status = "pending"
    title = "Term fee"


def _principal():
    return types.SimpleNamespace(user_id=uuid.uuid4(), school_id=str(uuid.uuid4()))


def test_no_order_and_no_verify_where_online_payment_is_not_set_up(monkeypatch):
    async def payable(*_a, **_k):
        return _Inv()

    async def none_mode(*_a, **_k):
        return None

    async def get(self, _id):
        return _Inv()

    async def may_see(*_a, **_k):
        return True

    async def no_existing(*_a, **_k):
        return None

    async def applied(*_a, **_k):  # pragma: no cover - must never be reached
        raise AssertionError("a payment was recorded")

    monkeypatch.setattr(payments, "_guard_payable", payable)
    monkeypatch.setattr(payments, "_school_mode", none_mode)
    monkeypatch.setattr(payments.InvoiceRepository, "get", get)
    monkeypatch.setattr(payments, "may_see_invoice", may_see)
    monkeypatch.setattr(payments, "_existing_by_reference", no_existing)
    monkeypatch.setattr(payments, "_apply_payment", applied)
    monkeypatch.setattr(payments, "active_school_id", lambda p: p.school_id)
    monkeypatch.setattr(gateway, "_settings", lambda: _s())

    with pytest.raises(payments.OnlinePaymentUnavailable):
        asyncio.run(payments.create_order(str(_Inv.id), principal=_principal(), db=None))
    body = payments.VerifyIn(order_id="sim_order_x", payment_id="sim_sim_order_x")
    with pytest.raises(payments.OnlinePaymentUnavailable):
        asyncio.run(payments.verify_payment(str(_Inv.id), body, principal=_principal(), db=None))
    assert asyncio.run(payments.online_status(principal=_principal(), db=None))["available"] is False
