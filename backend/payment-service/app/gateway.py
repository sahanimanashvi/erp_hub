"""Payment-gateway seam.

Two providers behind one interface so the same endpoints work in both:

* ``simulated`` — no external call. ``create_order`` mints a local order id and
  ``verify_*`` always succeeds. Lets the whole pay flow run end-to-end in dev and
  demo without any keys or network.
* ``razorpay`` — a real Razorpay order via their REST API (over httpx, no SDK
  dependency), with HMAC-SHA256 signature verification for both the checkout
  callback and the webhook, exactly as Razorpay documents.

Selected by ``PAYMENT_PROVIDER``; switching to live is a config change, not a
code change.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from dataclasses import dataclass
from decimal import Decimal

import httpx

from app.settings import get_settings

_RAZORPAY_API = "https://api.razorpay.com/v1"


@dataclass
class Order:
    order_id: str
    amount_paise: int
    currency: str
    key_id: str  # public key the browser checkout needs ("" in simulated mode)
    provider: str


def _settings():
    return get_settings()


def provider() -> str:
    return _settings().payment_provider


def live_ready() -> bool:
    """Razorpay is selected and has its keys: real money can move."""
    s = _settings()
    return s.payment_provider == "razorpay" and bool(s.razorpay_key_id and s.razorpay_key_secret)


def simulated_allowed(*, school_id: str | None, school_slug: str | None) -> bool:
    """Whether a simulated payment may be recorded for this school.

    A simulated payment marks an invoice paid with no money moving. That is the
    point in development and in the demo school, and a disaster anywhere else:
    on a production server it is allowed only for the schools named in
    SIMULATED_PAYMENT_SCHOOLS (the demo), never by default.
    """
    s = _settings()
    if s.payment_provider == "razorpay":
        return False
    if getattr(s, "environment", "development") != "production":
        return True
    allowed = {x.strip().lower() for x in str(getattr(s, "simulated_payment_schools", "") or "").split(",") if x.strip()}
    return bool(allowed & {str(school_id or "").lower(), str(school_slug or "").lower()} - {""})


def online_mode(*, school_id: str | None, school_slug: str | None) -> str | None:
    """"live" (Razorpay), "demo" (simulated, allowed here), or None: online
    payment is not set up for this school."""
    if live_ready():
        return "live"
    if simulated_allowed(school_id=school_id, school_slug=school_slug):
        return "demo"
    return None


def _to_paise(amount: Decimal) -> int:
    # Razorpay works in the smallest currency unit.
    return int((Decimal(amount) * 100).to_integral_value())


async def create_order(*, amount: Decimal, receipt: str, notes: dict[str, str]) -> Order:
    """Create a gateway order for `amount` (rupees). `receipt`/`notes` let the
    webhook map a payment back to our invoice."""
    s = _settings()
    paise = _to_paise(amount)
    if s.payment_provider != "razorpay":
        return Order(order_id=f"sim_order_{uuid.uuid4().hex[:20]}", amount_paise=paise,
                     currency="INR", key_id="", provider="simulated")

    if not (s.razorpay_key_id and s.razorpay_key_secret):
        raise RuntimeError("PAYMENT_PROVIDER=razorpay but RAZORPAY_KEY_ID/SECRET are unset")
    async with httpx.AsyncClient(timeout=20) as client:
        resp = await client.post(
            f"{_RAZORPAY_API}/orders",
            auth=(s.razorpay_key_id, s.razorpay_key_secret),
            json={"amount": paise, "currency": "INR", "receipt": receipt[:40], "notes": notes},
        )
        resp.raise_for_status()
        data = resp.json()
    return Order(order_id=data["id"], amount_paise=paise, currency="INR",
                 key_id=s.razorpay_key_id, provider="razorpay")


def can_validate_vpa() -> bool:
    """A UPI ID can be checked only through Razorpay with its keys set; the
    simulated provider has nothing to ask (Principal BUG-71)."""
    s = _settings()
    return s.payment_provider == "razorpay" and bool(s.razorpay_key_id and s.razorpay_key_secret)


@dataclass
class VpaCheck:
    vpa: str
    valid: bool
    customer_name: str | None


async def validate_vpa(vpa: str) -> VpaCheck:
    """Ask Razorpay whether a UPI ID exists and whose it is
    (POST /v1/payments/validate/vpa). Razorpay answers 200 with success and the
    account holder's name, or 400 for an ID that does not exist."""
    s = _settings()
    if not can_validate_vpa():
        raise RuntimeError("UPI ID checking needs PAYMENT_PROVIDER=razorpay with its keys")
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.post(
            f"{_RAZORPAY_API}/payments/validate/vpa",
            auth=(s.razorpay_key_id, s.razorpay_key_secret),
            json={"vpa": vpa},
        )
    if resp.status_code == 400:
        return VpaCheck(vpa=vpa, valid=False, customer_name=None)
    resp.raise_for_status()
    data = resp.json()
    return VpaCheck(vpa=str(data.get("vpa") or vpa), valid=bool(data.get("success")),
                    customer_name=(str(data["customer_name"]) if data.get("customer_name") else None))


def verify_checkout(*, order_id: str, payment_id: str, signature: str) -> bool:
    """Verify the signature Razorpay Checkout returns to the browser:
    HMAC_SHA256(order_id + "|" + payment_id, key_secret)."""
    s = _settings()
    if s.payment_provider != "razorpay":
        return True  # simulated: the client's "success" is authoritative
    if not (order_id and payment_id and signature):
        return False
    expected = hmac.new(
        s.razorpay_key_secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(expected, signature)


def verify_webhook(*, raw_body: bytes, signature: str) -> bool:
    """Verify a Razorpay webhook: HMAC_SHA256(raw_body, webhook_secret)."""
    s = _settings()
    if s.payment_provider != "razorpay":
        return False  # webhooks are only meaningful with the real provider
    if not (s.razorpay_webhook_secret and signature):
        return False
    expected = hmac.new(s.razorpay_webhook_secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


def parse_webhook(raw_body: bytes) -> dict:
    """Pull the fields we act on out of a payment.captured webhook."""
    event = json.loads(raw_body)
    entity = (event.get("payload", {}).get("payment", {}).get("entity", {}))
    return {
        "event": event.get("event", ""),
        "payment_id": entity.get("id", ""),
        "order_id": entity.get("order_id", ""),
        "amount": Decimal(entity.get("amount", 0)) / 100,
        "invoice_id": (entity.get("notes", {}) or {}).get("invoice_id", ""),
    }
