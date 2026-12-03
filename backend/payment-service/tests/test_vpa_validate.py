"""Principal BUG-71: Verify UPI ID asks Razorpay (mocked here; never called live)."""

from __future__ import annotations

import asyncio
import os
import types

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app import gateway  # noqa: E402
from app.api.routes import payments  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402

RAZORPAY = types.SimpleNamespace(payment_provider="razorpay", razorpay_key_id="rzp_test_k", razorpay_key_secret="s3cret")
SIMULATED = types.SimpleNamespace(payment_provider="simulated", razorpay_key_id="", razorpay_key_secret="")


def _fake_http(monkeypatch, status: int, payload: dict, seen: list):
    class Resp:
        status_code = status

        def json(self):
            return payload

        def raise_for_status(self):
            if status >= 400:
                raise RuntimeError(status)

    class Client:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, auth=None, json=None):
            seen.append((url, auth, json))
            return Resp()

    monkeypatch.setattr(gateway.httpx, "AsyncClient", Client)


def test_a_real_vpa_comes_back_with_its_holder(monkeypatch) -> None:
    monkeypatch.setattr(gateway, "_settings", lambda: RAZORPAY)
    seen: list = []
    _fake_http(monkeypatch, 200, {"vpa": "school@okaxis", "success": True, "customer_name": "GREEN VALLEY TRUST"}, seen)
    out = asyncio.run(payments.vpa_validate(payments.VpaIn(vpa="school@okaxis"), None))
    assert {k: out[k] for k in ("vpa", "valid", "customer_name", "checked", "active")} == {
        "vpa": "school@okaxis", "valid": True, "customer_name": "GREEN VALLEY TRUST", "checked": "razorpay", "active": True,
    }
    assert seen[0][0].endswith("/payments/validate/vpa") and seen[0][1] == ("rzp_test_k", "s3cret")


def test_an_unknown_vpa_is_not_valid(monkeypatch) -> None:
    monkeypatch.setattr(gateway, "_settings", lambda: RAZORPAY)
    _fake_http(monkeypatch, 400, {"error": {"description": "Invalid VPA"}}, [])
    out = asyncio.run(payments.vpa_validate(payments.VpaIn(vpa="nobody@okaxis"), None))
    assert out["valid"] is False and out["customer_name"] is None


def test_without_razorpay_the_shape_and_handle_are_checked(monkeypatch) -> None:
    """Principal BUG-71, second round: the tester found no Verify button at all
    on a server without Razorpay. Verify VPA is always offered; without Razorpay
    it checks the shape and the handle, says so ("format"), and calls nobody."""
    monkeypatch.setattr(gateway, "_settings", lambda: SIMULATED)
    _fake_http(monkeypatch, 200, {}, seen := [])
    assert asyncio.run(payments.vpa_check_available(None)) == {"available": False, "format_check": True}
    out = asyncio.run(payments.vpa_validate(payments.VpaIn(vpa=" school@OkAxis "), None))
    assert out["checked"] == "format" and out["valid"] is True and "active" not in out
    assert out["vpa"] == "school@okaxis" and out["provider"] == "Google Pay (Axis Bank)"
    typo = asyncio.run(payments.vpa_validate(payments.VpaIn(vpa="school@okaxix"), None))
    assert typo["valid"] is False and "@okaxix is not a UPI handle" in typo["problem"]
    assert seen == []


def test_a_malformed_vpa_is_refused_before_any_call(monkeypatch) -> None:
    monkeypatch.setattr(gateway, "_settings", lambda: RAZORPAY)
    _fake_http(monkeypatch, 200, {}, seen := [])
    with pytest.raises(AppError, match="name@bank"):
        asyncio.run(payments.vpa_validate(payments.VpaIn(vpa="not a vpa"), None))
    assert seen == []
