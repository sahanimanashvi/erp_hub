"""WhatsApp template sends: numbers, payload shape, and never raising."""

from __future__ import annotations

import asyncio
import io
import json
import urllib.error

import pytest
from skolar_common import whatsapp


@pytest.fixture
def wa(monkeypatch):
    monkeypatch.setenv("WHATSAPP_TOKEN", "tok")
    monkeypatch.setenv("WHATSAPP_PHONE_NUMBER_ID", "555")
    monkeypatch.delenv("WHATSAPP_API_URL", raising=False)
    monkeypatch.delenv("WHATSAPP_COUNTRY_CODE", raising=False)
    sent: list[dict] = []

    class _Resp(io.BytesIO):
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def fake_urlopen(req, timeout=0):
        body = json.loads(req.data)
        sent.append({"url": req.full_url, "auth": req.headers.get("Authorization"), "body": body})
        if body["to"].endswith("0000000000"):
            raise urllib.error.HTTPError(
                req.full_url, 400, "bad", {}, io.BytesIO(b'{"error":{"message":"not allowed"}}')
            )
        return _Resp(b'{"messages":[{"id":"wamid.1"}]}')

    monkeypatch.setattr(whatsapp.urllib.request, "urlopen", fake_urlopen)
    return sent


@pytest.mark.parametrize(
    ("raw", "out"),
    [
        ("98765 43210", "919876543210"),
        ("+91 98765-43210", "919876543210"),
        ("09876543210", "919876543210"),
        ("0044 7700 900123", "447700900123"),
        ("12345", None),
        ("", None),
        (None, None),
    ],
)
def test_numbers_become_international(raw, out):
    assert whatsapp.normalise(raw) == out


def test_off_without_credentials(monkeypatch):
    monkeypatch.delenv("WHATSAPP_TOKEN", raising=False)
    assert whatsapp.enabled() is False
    assert whatsapp.send_template("9876543210", "t", []) == (False, "not_configured")


def test_a_template_send(wa):
    ok, mid = whatsapp.send_template("9876543210", "class_live", ["Maths\nlive", "3 A", "now", "x"])
    assert ok and mid == "wamid.1"
    call = wa[0]
    assert call["url"] == "https://graph.facebook.com/v21.0/555/messages"
    assert call["auth"] == "Bearer tok"
    t = call["body"]["template"]
    assert call["body"]["to"] == "919876543210" and t["name"] == "class_live"
    # Newlines are not allowed in a template parameter.
    assert t["components"][0]["parameters"][0]["text"] == "Maths live"


def test_a_refusal_is_returned_not_raised(wa):
    ok, why = whatsapp.send_template("910000000000", "class_live", [])
    assert not ok and why == "not allowed"


def test_many_sends_once_per_number_and_counts(wa):
    out = asyncio.run(
        whatsapp.send_many(
            ["9876543210", "+91 98765 43210", "910000000000", "12", None], "class_live", ["a"]
        )
    )
    assert (out.sent, out.failed, out.skipped) == (1, 1, 2)
    assert len(wa) == 2 and out.errors == ["not allowed"]


def test_template_names_can_be_renamed(monkeypatch):
    monkeypatch.setenv("WHATSAPP_TEMPLATE_CLASS_LIVE", "skolar_live_v2")
    assert whatsapp.template_name("class_live", "class_live") == "skolar_live_v2"


# ---- Communication > WhatsApp: a message the school writes (sheet round 10, BUG-50)


def test_access_token_name_is_read_and_unconfigured_says_so(monkeypatch):
    for k in ("WHATSAPP_TOKEN", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"):
        monkeypatch.delenv(k, raising=False)
    calls = []
    monkeypatch.setattr(whatsapp.urllib.request, "urlopen", lambda *a, **k: calls.append(a))
    assert whatsapp.send_message("9876543210", "Hello") == (False, "not_configured")
    monkeypatch.setenv("WHATSAPP_ACCESS_TOKEN", "tok2")
    assert whatsapp.enabled() is False  # still no phone number id
    monkeypatch.setenv("WHATSAPP_PHONE_NUMBER_ID", "555")
    assert whatsapp.enabled() is True
    assert calls == []


def test_a_written_message_goes_as_text_without_a_template_name(wa, monkeypatch):
    monkeypatch.delenv("WHATSAPP_TEMPLATE_NAME", raising=False)
    monkeypatch.delenv("WHATSAPP_TOKEN", raising=False)
    monkeypatch.setenv("WHATSAPP_ACCESS_TOKEN", "tok2")
    ok, mid = whatsapp.send_message("+91 98765 43210", "School closed tomorrow.\nStay safe.")
    assert ok and mid == "wamid.1"
    call = wa[0]
    assert call["url"] == "https://graph.facebook.com/v21.0/555/messages"
    assert call["auth"] == "Bearer tok2"
    assert call["body"] == {
        "messaging_product": "whatsapp", "to": "919876543210", "type": "text",
        "text": {"preview_url": False, "body": "School closed tomorrow.\nStay safe."},
    }


def test_a_written_message_goes_as_the_templates_one_parameter(wa, monkeypatch):
    monkeypatch.setenv("WHATSAPP_TEMPLATE_NAME", "school_message")
    monkeypatch.setenv("WHATSAPP_TEMPLATE_LANG", "en_US")
    assert whatsapp.message_template() == ("school_message", "en_US")
    ok, _ = whatsapp.send_message("9876543210", "School closed tomorrow.\nStay safe.")
    assert ok
    body = wa[0]["body"]
    assert body["type"] == "template" and "text" not in body
    t = body["template"]
    assert t["name"] == "school_message" and t["language"] == {"code": "en_US"}
    assert t["components"] == [{"type": "body", "parameters": [{"type": "text", "text": "School closed tomorrow. Stay safe."}]}]


def test_a_written_message_refusal_and_bad_numbers_are_results(wa, monkeypatch):
    monkeypatch.delenv("WHATSAPP_TEMPLATE_NAME", raising=False)
    assert whatsapp.send_message("910000000000", "Hi") == (False, "not allowed")
    assert whatsapp.send_message("123", "Hi") == (False, "invalid_number")
    assert whatsapp.send_message("9876543210", "  ") == (False, "empty_message")
    assert len(wa) == 1
