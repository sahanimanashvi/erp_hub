"""The simulated provider can never record a real school's payment in production.

Parent BUG-047: "Pay" marked an invoice paid at once with no money moving,
because PAYMENT_PROVIDER defaults to "simulated" and production never set it.

Security fix (2026-12): simulating was then still allowed whenever
ENVIRONMENT != "production" — and ENVIRONMENT defaults to "development", so a
box that never set it took free "payments" for every school. It now needs an
explicit PAYMENTS_ALLOW_SIMULATED=1 AND a non-production server; default off,
and no school can opt itself in on production.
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


def _s(provider="simulated", env="production", schools="", key="", secret="", allow=False):
    return types.SimpleNamespace(payment_provider=provider, environment=env, simulated_payment_schools=schools,
                                 razorpay_key_id=key, razorpay_key_secret=secret, payments_allow_simulated=allow)


def test_simulated_is_refused_in_production_even_when_switched_on(monkeypatch):
    # The old SIMULATED_PAYMENT_SCHOOLS production allowlist no longer opens it.
    monkeypatch.setattr(gateway, "_settings", lambda: _s(schools="green-valley", allow=True))
    assert gateway.online_mode(school_id=str(uuid.uuid4()), school_slug="dps-noida") is None
    assert gateway.online_mode(school_id=DEMO_ID, school_slug="green-valley") is None
    monkeypatch.setattr(gateway, "_settings", lambda: _s(schools=DEMO_ID, allow=True))
    assert gateway.online_mode(school_id=DEMO_ID, school_slug="x") is None


def test_simulated_is_off_by_default_outside_production(monkeypatch):
    # Regression: a non-production ENVIRONMENT alone used to switch it on.
    for env in ("development", "staging"):
        monkeypatch.setattr(gateway, "_settings", lambda env=env: _s(env=env))
        assert gateway.simulated_allowed(school_id="any", school_slug="any") is False
        assert gateway.online_mode(school_id="any", school_slug="any") is None


def test_simulated_needs_the_explicit_flag_outside_production(monkeypatch):
    for env in ("development", "staging"):
        monkeypatch.setattr(gateway, "_settings", lambda env=env: _s(env=env, allow=True))
        assert gateway.online_mode(school_id="any", school_slug="any") == "demo"
    # Only a real True counts: a stray truthy string does not switch it on.
    monkeypatch.setattr(gateway, "_settings", lambda: _s(env="development", allow="0"))
    assert gateway.online_mode(school_id="any", school_slug="any") is None


def test_flag_is_read_from_the_environment_and_defaults_off(monkeypatch):
    from app.settings import PaymentSettings

    monkeypatch.delenv("PAYMENTS_ALLOW_SIMULATED", raising=False)
    assert PaymentSettings(_env_file=None).payments_allow_simulated is False
    monkeypatch.setenv("PAYMENTS_ALLOW_SIMULATED", "1")
    assert PaymentSettings(_env_file=None).payments_allow_simulated is True


def test_razorpay_needs_its_keys(monkeypatch):
    monkeypatch.setattr(gateway, "_settings", lambda: _s(provider="razorpay", allow=True, env="development"))
    assert gateway.online_mode(school_id="a", school_slug="a") is None
    monkeypatch.setattr(gateway, "_settings", lambda: _s(provider="razorpay", key="rzp_k", secret="s", allow=True))
    assert gateway.online_mode(school_id="a", school_slug="a") == "live"


SCHOOL = str(uuid.uuid4())


class _Inv:
    id = uuid.uuid4()
    school_id = SCHOOL
    amount = Decimal("500")
    amount_paid = Decimal("0")
    status = "pending"
    title = "Term fee"


def _principal():
    return types.SimpleNamespace(user_id=uuid.uuid4(), school_id=SCHOOL)


def test_no_order_and_no_verify_where_online_payment_is_not_set_up(monkeypatch):
    async def payable(*_a, **_k):
        return _Inv()

    async def none_mode(*_a, **_k):
        return None

    async def get(self, _id):
        return _Inv()

    async def may_see(*_a, **_k):
        return True

    async def applied(*_a, **_k):  # pragma: no cover - must never be reached
        raise AssertionError("a payment was recorded")

    monkeypatch.setattr(payments, "_guard_payable", payable)
    monkeypatch.setattr(payments, "_school_mode", none_mode)
    monkeypatch.setattr(payments.InvoiceRepository, "get", get)
    monkeypatch.setattr(payments, "may_see_invoice", may_see)
    monkeypatch.setattr(payments, "_apply_payment", applied)
    monkeypatch.setattr(payments, "_apply_gateway_payment", applied)
    monkeypatch.setattr(payments, "active_school_id", lambda p: p.school_id)
    monkeypatch.setattr(gateway, "_settings", lambda: _s())

    with pytest.raises(payments.OnlinePaymentUnavailable):
        asyncio.run(payments.create_order(str(_Inv.id), principal=_principal(), db=None))
    body = payments.VerifyIn(order_id="sim_order_x", payment_id="sim_sim_order_x")
    with pytest.raises(payments.OnlinePaymentUnavailable):
        asyncio.run(payments.verify_payment(str(_Inv.id), body, principal=_principal(), db=None))
    assert asyncio.run(payments.online_status(principal=_principal(), db=None))["available"] is False
