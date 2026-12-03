"""Principal BUG-53: a new enquiry is acknowledged to the family, once, on the
first channel that works, when the school has turned it on. No gateway is
called here."""

from __future__ import annotations

import asyncio
import os
import sys
import types
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import enquiry_ack  # noqa: E402


@pytest.fixture
def gateways(monkeypatch):
    sent: list[tuple[str, str]] = []
    state = {"wa": False, "sms": True, "email": True, "sms_ok": True}
    monkeypatch.setattr(enquiry_ack.whatsapp, "enabled", lambda: state["wa"])
    monkeypatch.setattr(enquiry_ack.whatsapp, "send_template", lambda to, t, p: (sent.append(("whatsapp", to)) or True, "id"))
    monkeypatch.setattr(enquiry_ack.channels, "sms_enabled", lambda: state["sms"])
    monkeypatch.setattr(enquiry_ack.channels, "send_sms", lambda to, body: sent.append(("sms", body)) or state["sms_ok"])
    monkeypatch.setattr(enquiry_ack.channels, "email_enabled", lambda: state["email"])
    monkeypatch.setattr(enquiry_ack.channels, "send_email", lambda to, s, b: sent.append(("email", to)) or True)
    return state, sent


def _send(**kw):
    args = dict(school="Green Valley", parent="Ravi", child="Asha", class_applied="Class 1",
                phone="9876543210", email="ravi@example.com", contact_mode=None)
    args.update(kw)
    return enquiry_ack.send(**args)


def test_sms_is_used_when_whatsapp_is_not_configured(gateways) -> None:
    _, sent = gateways
    assert _send() == "sms"
    assert len(sent) == 1 and "Asha" in sent[0][1] and "Green Valley" in sent[0][1]


def test_the_familys_preferred_channel_goes_first(gateways) -> None:
    _, sent = gateways
    assert _send(contact_mode="email") == "email"
    assert sent == [("email", "ravi@example.com")]


def test_a_failed_channel_falls_through_to_the_next(gateways) -> None:
    state, sent = gateways
    state["sms_ok"] = False
    assert _send() == "email"
    assert [c for c, _ in sent] == ["sms", "email"]


def test_whatsapp_first_when_configured(gateways) -> None:
    state, sent = gateways
    state["wa"] = True
    assert _send() == "whatsapp"
    assert len(sent) == 1


def test_nothing_configured_sends_nothing(gateways) -> None:
    state, sent = gateways
    state.update(sms=False, email=False)
    assert _send() is None and sent == []


@pytest.mark.parametrize(("value", "on"), [({"enquiry_ack": True}, True), ({"enquiry_ack": False}, False), ({}, False), (None, False)])
def test_it_is_off_unless_the_school_turns_it_on(value, on) -> None:
    db = types.SimpleNamespace(execute=lambda *_a, **_k: _ret(value))
    assert asyncio.run(enquiry_ack.is_on(db, "00000000-0000-0000-0000-000000000001")) is on


async def _ret(value):
    return types.SimpleNamespace(scalar=lambda: value)
