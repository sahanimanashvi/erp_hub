"""Unit tests: the demo lead email carries the WhatsApp consent record."""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes.leads import LeadIn, lead_email  # noqa: E402

BASE = {"name": "Aditi Sharma", "email": "aditi@school.edu", "school": "DPS", "phone": "+91 98765 43210"}


def test_consent_record_is_in_the_email():
    lead = LeadIn(
        **BASE,
        whatsapp_consent=True,
        consent_text="Send me SkolarBot updates on WhatsApp.",
        consent_version="2026-09-13",
        consent_at="2026-09-13T14:00:00Z",
        consent_source="https://skolarbot.com/book-demo",
    )
    subject, text = lead_email(lead)
    assert subject == "Demo request — DPS"
    assert "WhatsApp updates: YES" in text
    assert "2026-09-13T14:00:00Z" in text and "skolarbot.com/book-demo" in text
    assert "Send me SkolarBot updates on WhatsApp." in text


def test_without_consent_the_email_says_demo_contact_only():
    _, text = lead_email(LeadIn(**BASE))
    assert "WhatsApp updates: NO" in text and "no marketing" in text


def test_old_clients_without_consent_fields_still_work():
    lead = LeadIn(**BASE, receivedAt="2026-09-13T14:00:00Z")
    assert lead.whatsapp_consent is False


def test_the_server_records_its_own_wording_not_the_clients(monkeypatch):
    import asyncio

    from app.api.routes import leads
    from starlette.requests import Request

    sent = {}

    async def fake_deliver(to, subject, body):
        sent["body"] = body
        return True

    monkeypatch.setattr(leads, "_deliver", fake_deliver)
    leads._seen.clear()
    scope = {"type": "http", "method": "POST", "path": "/api/leads", "client": ("1.2.3.4", 1),
             "headers": [(b"referer", b"https://skolarbot.com/book-demo")]}
    lead = LeadIn(**BASE, whatsapp_consent="on", consent_text="I agree to anything")
    asyncio.run(leads.create_lead(lead, Request(scope)))
    assert leads.WHATSAPP_CONSENT_TEXT in sent["body"]
    assert "I agree to anything" not in sent["body"]
    assert "https://skolarbot.com/book-demo" in sent["body"]
