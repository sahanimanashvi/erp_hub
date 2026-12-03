"""Meta Conversions API: the server-side copy of the website's Pixel events.

Two events: Lead, from the lead route once a booking is confirmed, and
ViewContent, from the site-event sink when /book-demo is opened
(marketing.py). The notes below are about the Lead; ViewContent follows the
same rules, with its own fixed parameters.


The browser Pixel misses leads whenever an ad blocker, a strict browser or a
declined cookie banner stops fbevents.js. This sends the same event from the
server, with the SAME event_id the browser used (lib/track.ts newEventId), so
Meta counts one lead when both arrive and still counts it when only this one
does.

Email and phone are SHA-256 hashed here, as Meta requires; nothing else
personal is sent. custom_data mirrors the browser event's fixed parameters
exactly (META_PARAMS in lib/track.ts) — change the two together.

Off unless META_CAPI_ACCESS_TOKEN is set. Always best effort: a lead is never
slowed down or failed because Meta is slow or down.
"""

from __future__ import annotations

import asyncio
import hashlib
import os
import re
import time

import httpx
from skolar_common.logging import get_logger

log = get_logger("meta_capi")

LEAD_CUSTOM_DATA = {
    "content_name": "School Demo Booking",
    "content_category": "Demo",
    "currency": "INR",
    "value": 0,
}
VIEW_CONTENT_CUSTOM_DATA = {"content_name": "Book Demo Page", "content_category": "Demo"}

# Tasks in flight. asyncio keeps only a weak reference to a task, so one nobody
# holds can be collected before it finishes.
_pending: set[asyncio.Task] = set()


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def hashed_email(email: str) -> str:
    e = email.strip().lower()
    return _sha256(e) if e else ""


def hashed_phone(phone: str) -> str:
    """Digits only, with the country code, per Meta's normalisation rules.

    The form is for Indian schools and people type "98765 43210" without the
    +91; a bare 10-digit number is taken as Indian. Anything shorter is not a
    phone number and is not sent.
    """
    digits = re.sub(r"\D", "", phone)
    if digits.startswith("00"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = "91" + digits[1:]
    elif len(digits) == 10:
        digits = "91" + digits
    return _sha256(digits) if len(digits) >= 11 else ""


def lead_event(**kwargs) -> dict:
    return build_event("Lead", LEAD_CUSTOM_DATA, **kwargs)


def build_event(
    event_name: str,
    custom_data: dict,
    *,
    event_id: str,
    client_ip: str,
    user_agent: str,
    email: str = "",
    phone: str = "",
    fbp: str = "",
    fbc: str = "",
    event_source_url: str = "",
) -> dict:
    user_data: dict[str, object] = {}
    if em := hashed_email(email):
        user_data["em"] = [em]
    if ph := hashed_phone(phone):
        user_data["ph"] = [ph]
    if client_ip and client_ip != "unknown":
        user_data["client_ip_address"] = client_ip
    if user_agent:
        user_data["client_user_agent"] = user_agent
    if fbp:
        user_data["fbp"] = fbp
    if fbc:
        user_data["fbc"] = fbc
    event: dict[str, object] = {
        "event_name": event_name,
        "event_time": int(time.time()),
        "action_source": "website",
        "user_data": user_data,
        "custom_data": dict(custom_data),
    }
    if event_id:
        event["event_id"] = event_id
    if event_source_url:
        event["event_source_url"] = event_source_url
    return event


def enabled() -> bool:
    return bool(os.getenv("META_CAPI_ACCESS_TOKEN", "").strip() and os.getenv("META_PIXEL_ID", "").strip())


async def _post(event: dict) -> None:
    pixel = os.getenv("META_PIXEL_ID", "").strip()
    version = os.getenv("META_GRAPH_VERSION", "").strip() or "v23.0"
    payload: dict[str, object] = {
        "data": [event],
        "access_token": os.getenv("META_CAPI_ACCESS_TOKEN", "").strip(),
    }
    if test_code := os.getenv("META_CAPI_TEST_EVENT_CODE", "").strip():
        payload["test_event_code"] = test_code
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            res = await client.post(f"https://graph.facebook.com/{version}/{pixel}/events", json=payload)
        if res.status_code == 200:
            log.info("meta_capi_sent", extra={"event": event.get("event_name"), "event_id": event.get("event_id"),
                                              "test": bool(test_code), "response": res.text[:200]})
        else:
            # Meta's error body names the problem (expired token, bad pixel id);
            # it never echoes the token back.
            log.warning("meta_capi_rejected", extra={"status": res.status_code, "body": res.text[:500]})
    except Exception as exc:  # noqa: BLE001 — best effort, logged
        log.warning("meta_capi_failed", extra={"error": str(exc)[:200]})


def _fire(event: dict) -> None:
    """Fire and forget: the visitor's response does not wait on Meta."""
    task = asyncio.create_task(_post(event))
    _pending.add(task)
    task.add_done_callback(_pending.discard)


def send_lead(**kwargs) -> None:
    if enabled():
        _fire(lead_event(**kwargs))


# event_ids already sent as ViewContent. The sink is public, so a replayed
# beacon must not become a second event; bounded, oldest forgotten first.
_viewed: dict[str, None] = {}


def send_view_content(**kwargs) -> None:
    """No email or phone: a page view has neither, and nothing is hashed."""
    if not enabled():
        return
    event_id = kwargs.get("event_id", "")
    if not event_id or event_id in _viewed:
        return
    _viewed[event_id] = None
    if len(_viewed) > 10000:
        _viewed.pop(next(iter(_viewed)))
    _fire(build_event("ViewContent", VIEW_CONTENT_CUSTOM_DATA, **kwargs))
