"""Security regression: a school's notice is worded by that school, never another.

load_document read ``school_settings`` by key alone and trusted RLS to mean
"this school". payment-service credits Razorpay webhook payments on an
RLS-bypassing session (there is no signed-in school), so the "Fee Received"
notice took whichever school's template document came first: a family could be
told of their payment in another school's words, name and phone number
included. The read now filters by the sending school when it is given.
"""
from __future__ import annotations

import asyncio
from types import SimpleNamespace

from skolar_common import notification_templates as nt

SCHOOL_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
SCHOOL_B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"


def _doc(subject: str) -> dict:
    return {"events": [{"name": "Fee Received", "subject": subject, "emailBody": "Receipt {receipt_no}."}]}


class _BypassDB:
    """Every school's settings visible, as on an RLS-bypassing session."""

    def __init__(self):
        self.rows = {SCHOOL_A: _doc("Paid at School A"), SCHOOL_B: _doc("Paid at School B")}
        self.params: list = []

    async def execute(self, stmt, params=None):
        self.params.append(params)
        sid = (params or {}).get("sid")
        value = self.rows.get(sid) if sid else next(iter(self.rows.values()))
        return SimpleNamespace(first=lambda: SimpleNamespace(value=value) if value else None)


def _render(db, **kw):
    return asyncio.run(nt.render_event(db, "fee_received", fallback_subject="Payment received",
                                       fallback_body="Thanks.", values={"receipt_no": "R-1"}, **kw))


def test_the_sending_schools_wording_is_used_whatever_the_session_can_see() -> None:
    db = _BypassDB()
    assert _render(db, school_id=SCHOOL_B) == ("Paid at School B", "Receipt R-1.")
    assert db.params[-1] == {"sid": SCHOOL_B}


def test_a_school_with_no_document_gets_the_built_in_wording_not_a_neighbours() -> None:
    db = _BypassDB()
    del db.rows[SCHOOL_B]
    assert _render(db, school_id=SCHOOL_B) == ("Payment received", "Thanks.")


def test_load_document_filters_by_school() -> None:
    db = _BypassDB()
    assert asyncio.run(nt.load_document(db, school_id=SCHOOL_A)) == _doc("Paid at School A")
    assert db.params == [{"sid": SCHOOL_A}]
