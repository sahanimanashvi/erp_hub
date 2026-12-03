"""The SMS / WhatsApp usage screens say what is true about the gateway.

They used to print a 2,082-SMS subscription and the sender id EDDESK for every
school. These pin what replaced that: a channel is "configured" only when the
server can actually send on it, and a sender id is only shown for a connected
gateway.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes.outbound import channel_state  # noqa: E402


def test_sms_is_not_configured_without_a_gateway(monkeypatch):
    monkeypatch.delenv("NOTIFY_CHANNELS", raising=False)
    monkeypatch.delenv("SMS_API_URL", raising=False)
    st = channel_state("sms")
    assert st["configured"] is False
    # No gateway, no sender id — printing one would claim messages go out as it.
    assert st["sender_id"] is None


def test_sms_listed_but_without_a_url_is_still_not_configured(monkeypatch):
    monkeypatch.setenv("NOTIFY_CHANNELS", "sms")
    monkeypatch.delenv("SMS_API_URL", raising=False)
    assert channel_state("sms")["configured"] is False


def test_a_connected_gateway_shows_its_sender(monkeypatch):
    monkeypatch.setenv("NOTIFY_CHANNELS", "sms")
    monkeypatch.setenv("SMS_API_URL", "https://sms.example/send")
    monkeypatch.setenv("SMS_SENDER", "SCHOOL")
    st = channel_state("sms")
    assert st["configured"] is True and st["sender_id"] == "SCHOOL"


def test_whatsapp_is_not_claimed_to_be_configured_without_credentials(monkeypatch):
    monkeypatch.setenv("NOTIFY_CHANNELS", "sms,email,whatsapp")
    for k in ("WHATSAPP_TOKEN", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"):
        monkeypatch.delenv(k, raising=False)
    assert channel_state("whatsapp")["configured"] is False
