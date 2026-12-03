"""Every step that moves money reads its row under a lock.

Same class as the gateway double credit (security audit 2026-12): a status or
balance checked on an unlocked read lets two concurrent clicks both pass —
two "mark refund paid" pay the refund out twice, two "clear cheque" record the
cheque twice, two "pay in advance" discount and receipt the same instalments
twice. Each now SELECTs … FOR UPDATE first, so the second click waits and then
sees what the first did.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402

from app.api.routes import fee_advance, fee_cheques, fee_config  # noqa: E402
from app.schemas import RefundApproveIn  # noqa: E402


class _Result:
    def __init__(self, rows):
        self._rows = list(rows)

    def scalars(self):
        return self

    def scalar_one_or_none(self):
        return self._rows[0] if self._rows else None

    def first(self):
        return self._rows[0] if self._rows else None

    def __iter__(self):
        return iter(self._rows)


class _DB:
    def __init__(self, answer):
        self.answer = answer
        self.sql: list[str] = []

    async def execute(self, stmt, *_a, **_k):
        try:
            self.sql.append(str(stmt.compile(dialect=postgresql.dialect())))
        except Exception:  # noqa: BLE001 - a text() clause
            self.sql.append(str(stmt))
        return _Result(self.answer(self.sql[-1]))

    async def flush(self):
        pass


def _office():
    return Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=Role.ACCOUNTANT)


def test_deciding_a_refund_locks_it_before_reading_its_status():
    # The second "mark paid" click: its locked read sees the first one's 'paid'.
    paid = types.SimpleNamespace(status="paid", invoice_id=uuid.uuid4())
    db = _DB(lambda sql: [paid] if "fee_refunds" in sql else [])
    with pytest.raises(AppError):
        asyncio.run(fee_config.decide_refund(str(uuid.uuid4()), RefundApproveIn(status="paid"),
                                             principal=_office(), db=db))
    assert "fee_refunds" in db.sql[0] and "FOR UPDATE" in db.sql[0]


def test_requesting_a_refund_locks_the_invoice_it_is_capped_by():
    db = _DB(lambda sql: [])
    body = fee_config.RefundCreate(invoice_id=str(uuid.uuid4()), amount=Decimal("100"), reason="excess")
    with pytest.raises(AppError):  # no such invoice here; what matters is how it was read
        asyncio.run(fee_config.request_refund(body, principal=_office(), db=db))
    assert "invoices" in db.sql[0] and "FOR UPDATE" in db.sql[0]


def test_clearing_a_cheque_locks_the_cheque_row():
    # The second "clear" click: its locked read sees 'cleared' and is refused.
    row = types.SimpleNamespace(status="cleared", cheque_date=date(2026, 1, 1), invoice_id=None)
    db = _DB(lambda sql: [row] if "fee_cheques" in sql else [])
    with pytest.raises(AppError):
        asyncio.run(fee_cheques.clear(str(uuid.uuid4()), fee_cheques.ClearIn(), principal=_office(), db=db))
    assert "fee_cheques" in db.sql[0] and "FOR UPDATE" in db.sql[0]


def test_bouncing_a_cheque_locks_the_cheque_row():
    row = types.SimpleNamespace(status="bounced")
    db = _DB(lambda sql: [row] if "fee_cheques" in sql else [])
    with pytest.raises(AppError):
        asyncio.run(fee_cheques.bounce(str(uuid.uuid4()), fee_cheques.BounceIn(reason="insufficient"),
                                       principal=_office(), db=db))
    assert "FOR UPDATE" in db.sql[0]


def test_paying_in_advance_locks_the_instalments():
    rule = {"enabled": True, "percent": 10}

    def answer(sql):
        return [rule] if "school_settings" in sql else []  # the instalments: already taken by the first click

    db = _DB(answer)
    body = fee_advance.AdvancePayIn(invoice_ids=[str(uuid.uuid4())])
    with pytest.raises(AppError):
        asyncio.run(fee_advance.pay_in_advance(str(uuid.uuid4()), body, principal=_office(), db=db))
    picked = [s for s in db.sql if "FROM invoices" in s]
    assert picked and "FOR UPDATE" in picked[0]
