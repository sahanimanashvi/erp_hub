"""Unit tests: the server-side Meta Lead (Conversions API)."""

from __future__ import annotations

import asyncio
import hashlib
import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app import meta_capi  # noqa: E402
from app.api.routes.leads import LeadIn  # noqa: E402


def sha(v: str) -> str:
    return hashlib.sha256(v.encode()).hexdigest()


def test_email_is_trimmed_lowercased_and_hashed():
    assert meta_capi.hashed_email("  Aditi@School.EDU ") == sha("aditi@school.edu")


def test_indian_numbers_get_the_country_code():
    want = sha("919876543210")
    for typed in ("+91 98765 43210", "98765 43210", "098765-43210", "0091 9876543210"):
        assert meta_capi.hashed_phone(typed) == want, typed
    assert meta_capi.hashed_phone("") == "" and meta_capi.hashed_phone("12345") == ""


def test_event_carries_hashes_and_fixed_params_only():
    ev = meta_capi.lead_event(
        event_id="abc", email="a@b.co", phone="9876543210", client_ip="1.2.3.4",
        user_agent="UA", fbp="fb.1.1.2", fbc="", event_source_url="https://skolarbot.com/book-demo",
    )
    assert ev["event_name"] == "Lead" and ev["event_id"] == "abc" and ev["action_source"] == "website"
    assert ev["custom_data"] == {"content_name": "School Demo Booking", "content_category": "Demo",
                                 "currency": "INR", "value": 0}
    ud = ev["user_data"]
    assert ud["em"] == [sha("a@b.co")] and ud["ph"] == [sha("919876543210")]
    assert ud["client_ip_address"] == "1.2.3.4" and ud["fbp"] == "fb.1.1.2" and "fbc" not in ud
    assert "a@b.co" not in str(ev) and "9876543210" not in str(ev)


def test_off_without_a_token(monkeypatch):
    monkeypatch.delenv("META_CAPI_ACCESS_TOKEN", raising=False)
    monkeypatch.setenv("META_PIXEL_ID", "1")
    assert not meta_capi.enabled()
    meta_capi.send_lead(event_id="x", email="a@b.co", phone="", client_ip="", user_agent="")  # no loop needed


def _post_lead(monkeypatch, delivered: bool):
    from app.api.routes import leads
    from starlette.requests import Request

    calls = []

    async def fake_deliver(to, subject, body):
        return delivered

    monkeypatch.setattr(leads, "_deliver", fake_deliver)
    monkeypatch.setattr(leads.meta_capi, "send_lead", lambda **kw: calls.append(kw))
    leads._seen.clear()
    scope = {"type": "http", "method": "POST", "path": "/api/leads", "client": ("127.0.0.1", 1),
             "headers": [(b"x-forwarded-for", b"5.6.7.8"), (b"user-agent", b"Chrome")]}
    lead = LeadIn(name="A", email="a@b.co", school="DPS", event_id="ev1", fbp="fb.1.1.2")
    try:
        asyncio.run(leads.create_lead(lead, Request(scope)))
    except Exception:  # noqa: BLE001 — the undelivered case raises _NotDelivered
        pass
    return calls


def test_a_delivered_lead_is_sent_once_with_the_browsers_event_id(monkeypatch):
    calls = _post_lead(monkeypatch, delivered=True)
    assert len(calls) == 1
    assert calls[0]["event_id"] == "ev1" and calls[0]["client_ip"] == "5.6.7.8"
    assert calls[0]["user_agent"] == "Chrome" and calls[0]["fbp"] == "fb.1.1.2"


def test_a_failed_lead_is_not_a_conversion(monkeypatch):
    assert _post_lead(monkeypatch, delivered=False) == []


def test_view_content_has_its_own_params_and_no_hashes(monkeypatch):
    monkeypatch.setenv("META_CAPI_ACCESS_TOKEN", "t")
    monkeypatch.setenv("META_PIXEL_ID", "1")
    fired = []
    monkeypatch.setattr(meta_capi, "_fire", fired.append)
    meta_capi._viewed.clear()
    kw = dict(event_id="v1", client_ip="1.2.3.4", user_agent="UA", fbp="fb.1.1.2",
              event_source_url="https://skolarbot.com/book-demo")
    meta_capi.send_view_content(**kw)
    meta_capi.send_view_content(**kw)  # a replayed beacon
    meta_capi.send_view_content(**{**kw, "event_id": ""})  # no id, no pairing: dropped
    assert len(fired) == 1
    ev = fired[0]
    assert ev["event_name"] == "ViewContent" and ev["event_id"] == "v1"
    assert ev["custom_data"] == {"content_name": "Book Demo Page", "content_category": "Demo"}
    assert "em" not in ev["user_data"] and "ph" not in ev["user_data"]


def test_sink_sends_view_content_only_for_book_demo_viewed(monkeypatch):
    from app.api.routes import marketing
    from starlette.requests import Request

    class FakeDb:
        def add(self, _):
            pass

        async def commit(self):
            pass

    calls = []
    monkeypatch.setattr(marketing.meta_capi, "send_view_content", lambda **kw: calls.append(kw))
    marketing._seen.clear()
    scope = {"type": "http", "method": "POST", "path": "/api/marketing/events", "client": ("127.0.0.1", 1),
             "headers": [(b"x-real-ip", b"9.9.9.9"), (b"x-forwarded-for", b"6.6.6.6, 9.9.9.9"),
                         (b"user-agent", b"Chrome")]}
    for event in ("pageview", "demo_portal_open", "book_demo_viewed"):
        body = marketing.EventIn(event=event, props={"event_id": "v9"}, fbp="fb.1.1.2",
                                 event_source_url="https://skolarbot.com/book-demo?utm_source=fb")
        asyncio.run(marketing.ingest(body, Request(scope), FakeDb()))
    assert len(calls) == 1
    assert calls[0]["event_id"] == "v9" and calls[0]["client_ip"] == "9.9.9.9"
    assert calls[0]["event_source_url"] == "https://skolarbot.com/book-demo"


def test_sales_email_says_where_the_lead_came_from():
    from app.api.routes.leads import lead_email

    lead = LeadIn(name="A", email="a@b.co", school="DPS", utm_source="facebook", utm_medium="paid",
                  utm_campaign="oct-demo", utm_content="video-1", fbclid="IwAR123", source_path="/book-demo")
    _, text = lead_email(lead)
    for want in ("Came from:", "oct-demo", "facebook", "paid", "video-1", "IwAR123", "/book-demo"):
        assert want in text, want
    _, direct = lead_email(LeadIn(name="A", email="a@b.co", school="DPS"))
    assert "no campaign tags" in direct
