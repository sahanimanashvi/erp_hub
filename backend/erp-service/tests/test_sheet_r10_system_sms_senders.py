"""Bug sheet round 10, Principal BUG-43: the automatic SMS read Setup > System
SMS Template.

The resolver itself is pinned in libs/py-common/tests/test_system_sms.py. These
pin that each automatic sender names its event, and that the admission enquiry
acknowledgement (sent after the response, so resolved before the commit) sends
the template's text with its DLT id. No gateway is called.
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import enquiry_ack  # noqa: E402
from skolar_common import system_sms  # noqa: E402

ROUTES = _HERE.parents[1] / "app" / "api" / "routes"
PAYMENTS = _HERE.parents[2] / "payment-service" / "app" / "api" / "routes" / "payments.py"


def _src(p: Path) -> str:
    return p.read_text(encoding="utf-8")


def test_each_automatic_sender_names_its_system_template() -> None:
    assert "sms_event=system_sms.FEE_PAYMENT, sms_values=values" in _src(PAYMENTS)
    assert "sms_event=system_sms.LEAVE_APPLY" in _src(ROUTES / "student_leave.py")
    assert 'sms_event=system_sms.RESULT_PUBLISH if kind == "published" else None' in _src(ROUTES / "exams.py")
    assert "sms_event=system_sms.RESULT_PUBLISH" in _src(ROUTES / "college_academics.py")
    assert "sms_event=system_sms.STUDENT_ABSENT" in _src(ROUTES / "attendance.py")
    adm = _src(ROUTES / "admissions.py")
    assert adm.count("enquiry_ack.sms_message(") == 2 and adm.count("sms=ack_sms") == 2
    named = {"FEE_PAYMENT", "LEAVE_APPLY", "RESULT_PUBLISH", "STUDENT_ABSENT", "ADMISSION_ENQUIRY"}
    assert {getattr(system_sms, n) for n in named} == {e.name for e in system_sms.EVENTS if e.automatic}


@pytest.fixture
def sms(monkeypatch):
    sent: list[tuple] = []
    monkeypatch.setattr(enquiry_ack.whatsapp, "enabled", lambda: False)
    monkeypatch.setattr(enquiry_ack.channels, "sms_enabled", lambda: True)
    monkeypatch.setattr(enquiry_ack.channels, "send_sms", lambda to, body, template_id=None: sent.append((body, template_id)) or True)
    return sent


def _ack(**kw):
    args = dict(school="Green Valley", parent="Ravi", child="Asha", class_applied="Class 1",
                phone="9876543210", email=None, contact_mode=None)
    args.update(kw)
    return enquiry_ack.send(**args)


def test_enquiry_sms_uses_the_template_and_its_dlt_id(sms) -> None:
    assert _ack(sms=("Dear Ravi, Asha's enquiry for Class 1 at Green Valley is in.", "1207")) == "sms"
    assert sms == [("Dear Ravi, Asha's enquiry for Class 1 at Green Valley is in.", "1207")]


def test_enquiry_sms_without_a_template_is_unchanged(sms) -> None:
    assert _ack() == "sms"
    assert sms == [(enquiry_ack.message(school="Green Valley", parent="Ravi", child="Asha", class_applied="Class 1"), None)]


def test_sms_message_fills_the_enquiry_variables(monkeypatch) -> None:
    async def fake(db, school_id, event, *, values=None, fallback):
        assert event == "Admission Enquiry"
        return system_sms.fill("Dear {parent_name}, {student_name} ({class_name}) at {school_name}", values), "77"

    monkeypatch.setattr(enquiry_ack.channels, "sms_enabled", lambda: True)
    monkeypatch.setattr(enquiry_ack.system_sms, "sms_for_event", fake)
    got = asyncio.run(enquiry_ack.sms_message(None, "s1", school="Green Valley", parent=None, child="Asha",
                                              class_applied="Class 1"))
    assert got == ("Dear Parent, Asha (Class 1) at Green Valley", "77")


def test_sms_message_looks_nothing_up_without_a_gateway(monkeypatch) -> None:
    monkeypatch.setattr(enquiry_ack.channels, "sms_enabled", lambda: False)
    monkeypatch.setattr(enquiry_ack.system_sms, "sms_for_event",
                        lambda *a, **k: (_ for _ in ()).throw(AssertionError("no lookup without SMS")))
    assert asyncio.run(enquiry_ack.sms_message(None, "s1", school="x", parent=None, child="y", class_applied=None)) is None
