"""Sheet round 10, BUG-43: automatic SMS read Setup > System SMS Template.

A school's enabled template for an event words that event's SMS (placeholders
filled) and its DLT id goes with it; with none the SMS is exactly what it was.
No network: the SMS gateway is replaced by a recorder.
"""

from __future__ import annotations

import asyncio
import contextlib
from types import SimpleNamespace

import pytest
from skolar_common import channels, notify, system_sms

SCHOOL = "33333333-3333-3333-3333-333333333333"
U1 = "11111111-1111-1111-1111-111111111111"


class _DB:
    """module_records holds ``templates`` ({event name: record data}) for SCHOOL."""

    def __init__(self, templates=None, fail=False, school="Faltu Public School"):
        self.templates = templates or {}
        self.fail = fail
        self.school = school
        self.calls: list[str] = []

    def begin_nested(self):
        return contextlib.AsyncExitStack()

    async def execute(self, stmt, params=None):
        if stmt is system_sms._TEMPLATE:
            self.calls.append("template")
            if self.fail:
                raise RuntimeError("module_records is unreachable")
            assert params["m"] == "cfg-system-sms-template" and params["s"] == SCHOOL
            hit = next((d for n, d in self.templates.items() if n.lower() == params["n"]), None)
            if hit is None or str(hit.get("enabled", True)).lower() == "false":
                return SimpleNamespace(first=lambda: None)
            row = SimpleNamespace(body=hit.get("smsBody"), sample=hit.get("sample"), dlt=hit.get("dlt"))
            return SimpleNamespace(first=lambda: row)
        if stmt is system_sms._SCHOOL:
            self.calls.append("school")
            return SimpleNamespace(scalar=lambda: self.school)
        if stmt is notify._SWITCHES:
            return SimpleNamespace(all=lambda: [])
        if stmt is notify._MEMBERS:  # every recipient here is the school's
            return SimpleNamespace(all=lambda: [SimpleNamespace(uid=u) for u in params["ids"]])
        return SimpleNamespace(all=lambda: [SimpleNamespace(id=U1, email=None, phone="9876543210")])


def _run(coro):
    return asyncio.run(coro)


FEE = {"name": "Fee Payment", "dlt": "1207160000000000001", "enabled": True,
       "smsBody": "Dear Parent, {amount_paid} received for {student_name}. Receipt {receipt_no}. {school_name}"}


def test_fill_replaces_known_placeholders_and_keeps_unknown_ones():
    out = system_sms.fill("Hi {student_name}, {studnet_name} {amount_paid}", {"student_name": "Asha", "amount_paid": 5})
    assert out == "Hi Asha, {studnet_name} 5"


def test_enabled_template_words_the_sms_and_brings_its_dlt_id():
    db = _DB({"Fee Payment": FEE})
    text, dlt = _run(system_sms.sms_for_event(
        db, SCHOOL, "Fee Payment", values={"student_name": "Asha", "amount_paid": "₹500", "receipt_no": "R-1"},
        fallback="Payment received\nReceipt R-1",
    ))
    assert text == "Dear Parent, ₹500 received for Asha. Receipt R-1. Faltu Public School"
    assert dlt == "1207160000000000001"


def test_no_template_sends_the_old_text_exactly_and_no_dlt():
    text, dlt = _run(system_sms.sms_for_event(_DB(), SCHOOL, "Fee Payment", values={}, fallback="Payment received\nX"))
    assert (text, dlt) == ("Payment received\nX", None)


def test_a_disabled_or_empty_template_is_not_used():
    off = dict(FEE, enabled=False)
    assert _run(system_sms.sms_for_event(_DB({"Fee Payment": off}), SCHOOL, "Fee Payment", fallback="old")) == ("old", None)
    empty = dict(FEE, smsBody="  ", sample="")
    assert _run(system_sms.sms_for_event(_DB({"Fee Payment": empty}), SCHOOL, "Fee Payment", fallback="old")) == ("old", None)


def test_the_name_match_ignores_case_and_another_events_template_is_not_used():
    db = _DB({"fee payment": FEE})
    assert _run(system_sms.sms_for_event(db, SCHOOL, "Fee Payment", fallback="old"))[1] == FEE["dlt"]
    assert _run(system_sms.sms_for_event(db, SCHOOL, "Leave Apply", fallback="old")) == ("old", None)


def test_an_unknown_event_or_a_failed_lookup_falls_back():
    assert _run(system_sms.sms_for_event(_DB({"Fee Payment": FEE}), SCHOOL, "Nope", fallback="old")) == ("old", None)
    assert _run(system_sms.sms_for_event(_DB({"Fee Payment": FEE}, fail=True), SCHOOL, "Fee Payment",
                                         fallback="old")) == ("old", None)


def test_school_name_is_looked_up_only_when_the_template_uses_it():
    db = _DB({"Leave Apply": {"name": "Leave Apply", "dlt": "9", "smsBody": "{student_name} leave {from_date}"}})
    text, _ = _run(system_sms.sms_for_event(db, SCHOOL, "Leave Apply",
                                            values={"student_name": "Asha", "from_date": "1 Dec"}, fallback="x"))
    assert text == "Asha leave 1 Dec" and "school" not in db.calls


def test_picker_events_say_which_are_sent_automatically():
    auto = {e.name for e in system_sms.EVENTS if e.automatic}
    assert auto == {"Fee Payment", "Leave Apply", "Result Publish", "Student Absent", "Admission Enquiry"}
    assert {"New Admission", "Attendance In", "Attendance Out", "Birthday"}.isdisjoint(auto)


@pytest.fixture
def sms_gateway(monkeypatch):
    """SMS (and only SMS) on, with the gateway replaced by a recorder."""
    monkeypatch.setenv("NOTIFY_CHANNELS", "sms")
    monkeypatch.setenv("SMS_API_URL", "https://sms.invalid/send")
    sent: list[tuple] = []
    monkeypatch.setattr(channels, "send_sms", lambda to, body, template_id=None: sent.append((to, body, template_id)) or True)
    return sent


def _notify(db, **kw):
    return _run(notify.notify_users(db, school_id=SCHOOL, user_ids=[U1], kind="payment",
                                    title="Payment received: ₹500", body="Receipt R-1.", **kw))


def test_notify_users_sends_the_template_with_its_dlt_id(sms_gateway):
    db = _DB({"Fee Payment": FEE})
    _notify(db, sms_event="Fee Payment", sms_values={"student_name": "Asha", "amount_paid": "₹500", "receipt_no": "R-1"})
    assert sms_gateway == [("9876543210", "Dear Parent, ₹500 received for Asha. Receipt R-1. Faltu Public School",
                            "1207160000000000001")]


def test_notify_users_without_a_template_sends_todays_text(sms_gateway):
    _notify(_DB(), sms_event="Fee Payment", sms_values={})
    _notify(_DB({"Fee Payment": FEE}))  # a notice that names no event
    assert sms_gateway == [("9876543210", "Payment received: ₹500\nReceipt R-1.", None)] * 2


def test_no_template_lookup_without_an_sms_gateway(monkeypatch):
    monkeypatch.setenv("NOTIFY_CHANNELS", "")
    db = _DB({"Fee Payment": FEE})
    _notify(db, sms_event="Fee Payment", sms_values={})
    assert "template" not in db.calls
