"""Bug sheet round 10, Principal BUG-50: Communication > WhatsApp sends through
Meta's WhatsApp Cloud API when the server has it, and says so when it does not.

The numbers come from the people's records (as e-mail and SMS since round 9),
one copy per number, in E.164 digits; WhatsApp's answer per send is what the
screen shows. No network: the HTTP call is replaced by a recorder.
"""

from __future__ import annotations

import io
import json
import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import urllib.error  # noqa: E402

import pytest  # noqa: E402
from app.api.routes import outbound  # noqa: E402
from app.api.routes.outbound import channel_state  # noqa: E402

_WA = ("WHATSAPP_TOKEN", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_TEMPLATE_NAME",
       "WHATSAPP_TEMPLATE_LANG", "WHATSAPP_API_URL", "WHATSAPP_COUNTRY_CODE")


@pytest.fixture
def no_whatsapp(monkeypatch):
    for k in _WA:
        monkeypatch.delenv(k, raising=False)


@pytest.fixture
def graph(monkeypatch, no_whatsapp):
    """WhatsApp configured, with Meta's endpoint replaced by a recorder."""
    monkeypatch.setenv("WHATSAPP_ACCESS_TOKEN", "test-token")
    monkeypatch.setenv("WHATSAPP_PHONE_NUMBER_ID", "1234567890")
    calls: list[dict] = []

    class _Resp(io.BytesIO):
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def fake_urlopen(req, timeout=0):
        body = json.loads(req.data)
        calls.append({"url": req.full_url, "auth": req.headers.get("Authorization"), "body": body})
        if body["to"] == "919999999999":
            raise urllib.error.HTTPError(req.full_url, 400, "bad", {}, io.BytesIO(
                b'{"error":{"message":"Re-engagement message: more than 24 hours have passed"}}'))
        return _Resp(b'{"messages":[{"id":"wamid.X"}]}')

    monkeypatch.setattr(outbound.whatsapp.urllib.request, "urlopen", fake_urlopen)
    return calls


def test_numbers_are_one_copy_each_in_e164() -> None:
    contacts = [("a@x.in", "98765 43210"), (None, "+91 98765-43210"), (None, "09876543210"),
                (None, "91234 56789"), (None, None), ("b@x.in", outbound._phone("12345"))]
    numbers, bad = outbound._whatsapp_numbers(contacts)
    assert numbers == ["919876543210", "919123456789"] and bad == 0


def test_unconfigured_says_so_and_sends_nothing(no_whatsapp) -> None:
    st = channel_state("whatsapp")
    assert st == {"configured": False, "sender_id": None, "provider": None, "message_mode": None, "template_name": None}
    status, detail = outbound._provider_outcome("whatsapp", 0, 0)
    assert status == "not_configured" and "No WhatsApp Business provider is connected" in detail


def test_configured_text_mode_payload_and_result(graph) -> None:
    st = channel_state("whatsapp")
    assert st["configured"] is True and st["message_mode"] == "text" and st["template_name"] is None
    accepted, errors = outbound._deliver_whatsapp(["919876543210", "919999999999"], "PTM on Saturday.")
    assert accepted == 1 and errors == ["Re-engagement message: more than 24 hours have passed"]
    ok = next(c for c in graph if c["body"]["to"] == "919876543210")
    assert ok["url"] == "https://graph.facebook.com/v21.0/1234567890/messages"
    assert ok["auth"] == "Bearer test-token"
    assert ok["body"] == {"messaging_product": "whatsapp", "to": "919876543210", "type": "text",
                          "text": {"preview_url": False, "body": "PTM on Saturday."}}
    status, detail = outbound._provider_outcome("whatsapp", accepted, 2, errors=errors)
    assert status == "partial"
    assert detail.startswith("1 of 2 WhatsApp messages accepted by WhatsApp (2 mobile numbers on file).")
    assert "WhatsApp said: Re-engagement message" in detail


def test_configured_template_mode_sends_the_text_as_its_one_parameter(graph, monkeypatch) -> None:
    monkeypatch.setenv("WHATSAPP_TEMPLATE_NAME", "school_notice")
    monkeypatch.setenv("WHATSAPP_TEMPLATE_LANG", "en")
    st = channel_state("whatsapp")
    assert st["message_mode"] == "template" and st["template_name"] == "school_notice"
    assert outbound._deliver_whatsapp(["919876543210"], "PTM on Saturday.") == (1, [])
    body = graph[0]["body"]
    assert body["type"] == "template" and body["template"]["name"] == "school_notice"
    assert body["template"]["language"] == {"code": "en"}
    assert body["template"]["components"][0]["parameters"] == [{"type": "text", "text": "PTM on Saturday."}]
    assert outbound._provider_outcome("whatsapp", 1, 1)[0] == "sent"


def test_nobody_with_a_number_is_a_failure_not_a_send(graph) -> None:
    status, detail = outbound._provider_outcome("whatsapp", 0, 0, unusable=2)
    assert status == "failed" and "Nobody picked has a mobile number on file" in detail
    assert "2 numbers on file are not a valid mobile number." in detail
    assert graph == []


# ---- The bell copy of a send does not also e-mail / text (sheet round 10, BUG-50)


class _SendDB:
    def add(self, row):
        self.row = row

    async def flush(self):
        pass

    async def refresh(self, row):
        import uuid
        from datetime import UTC, datetime

        row.id = uuid.uuid4()
        row.created_at = datetime.now(UTC)


@pytest.mark.parametrize("channel", ["whatsapp", "email", "sms", "app", "diary"])
def test_the_bell_copy_never_fans_out_to_email_or_sms(monkeypatch, no_whatsapp, channel) -> None:
    import asyncio
    import uuid
    from types import SimpleNamespace

    from app.schemas import OutboundSend

    calls: list[dict] = []

    async def fake_notify(db, **kw):
        calls.append(kw)
        return 2

    async def fake_recipients(db, school_id, body):
        return ["u1", "u2"]

    async def fake_allows(*a):
        return True

    async def fake_contacts(db, body, recipients):
        return [("mum@x.in", "9876543210")]

    monkeypatch.setattr(outbound, "notify_users", fake_notify)
    monkeypatch.setattr(outbound, "_recipients", fake_recipients)
    monkeypatch.setattr(outbound, "_event_allows", fake_allows)
    monkeypatch.setattr(outbound, "_contacts", fake_contacts)
    monkeypatch.setattr(outbound.channels, "email_enabled", lambda: False)
    monkeypatch.setattr(outbound.channels, "sms_enabled", lambda: False)
    school = str(uuid.uuid4())
    principal = SimpleNamespace(user_id=uuid.uuid4(), school_id=school, active_school_id=school)
    monkeypatch.setattr(outbound, "active_school_id", lambda p: school)
    out = asyncio.run(outbound.send_message(
        OutboundSend(channel=channel, audience_type="school", body="School closed tomorrow"),
        principal=principal, db=_SendDB(),
    ))
    assert len(calls) == 1 and calls[0]["email_sms"] is False
    assert out.delivered_count == 2
