"""A payment notice is worded by the invoice's own school.

The Razorpay webhook credits a payment on an RLS-bypassing session
(``system_session``: there is no signed-in school), and the "Fee Received"
notice read the school's template document by key alone, so it could take
another school's wording. The notice and the fee reminder now pass their school
to render_event, which reads that school's document only
(skolar_common/notification_templates.py).
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.rbac import Principal, Role  # noqa: E402

from app.api.routes import payments  # noqa: E402


def _capture(monkeypatch) -> list[dict]:
    asked: list[dict] = []

    async def render_event(_db, event, **kw):
        asked.append({"event": event, **kw})
        return "t", "b"

    async def notify_users(*_a, **_k):
        return 1

    monkeypatch.setattr(payments, "render_event", render_event)
    monkeypatch.setattr(payments, "notify_users", notify_users)
    return asked


def test_the_fee_received_notice_asks_for_the_invoices_school(monkeypatch):
    asked = _capture(monkeypatch)
    school = uuid.uuid4()
    invoice = NS(id=uuid.uuid4(), recipient_user_id=uuid.uuid4(), student_id=None, student_name="Riya",
                 amount=Decimal("1000"), title="Term fee")
    payment = NS(id=uuid.uuid4(), receipt_no="REC-00001")
    asyncio.run(payments._notify_payment(None, invoice=invoice, payment=payment, amount=Decimal("1000"),
                                         new_paid=Decimal("1000"), school_id=school, actor_id=None))
    assert asked[0]["event"] == "fee_received" and asked[0].get("school_id") == school


class _DB:
    async def execute(self, *_a, **_k):
        return NS(first=lambda: NS(name="Green Valley"), all=lambda: [])


def test_the_fee_reminder_asks_for_the_callers_school(monkeypatch):
    asked = _capture(monkeypatch)
    school = str(uuid.uuid4())
    inv = NS(id=uuid.uuid4(), status="pending", amount=Decimal("500"), amount_paid=Decimal("0"),
             recipient_user_id=uuid.uuid4(), student_id=None, due_date=None, title="Bus fee", invoice_no="INV-1")

    async def get(_self, _id):
        return inv

    monkeypatch.setattr(payments.InvoiceRepository, "get", get)
    who = Principal(user_id=str(uuid.uuid4()), school_id=school, role=Role.ACCOUNTANT)
    asyncio.run(payments.send_reminders(payments.RemindIn(invoice_ids=[str(inv.id)]), principal=who, db=_DB()))
    assert asked[0]["event"] == "fee_due_reminder" and asked[0].get("school_id") == school
