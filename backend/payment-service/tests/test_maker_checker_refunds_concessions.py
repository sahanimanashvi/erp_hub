"""Money going out, and fees waived, need a second person (or the principal).

Security review 2026-12, payments:

* fee_config.decide_refund: the FEE_MANAGE user who requested a refund could
  approve it and mark it paid themselves.
* fee_config.decide_concession: whoever awarded a concession that needs
  approval could approve it; and update_concession let them switch
  ``needs_approval`` off on a concession whose awards were waiting for it.
* payments.revert_payment: any receipt was reverted with no reason recorded.

Approving or paying out is now refused to the person who asked, unless they are
the principal (a small school's head may be the only other person there is).
Turning approval off on a concession with your own awards waiting counts as
approving them. A revert needs a reason, and the reason goes into the audit
entry. The module grants themselves (who holds FEE_MANAGE) are unchanged.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

import pytest
from pydantic import ValidationError

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402

from app.api.routes import fee_config, payments  # noqa: E402
from app.models import Invoice, Payment  # noqa: E402
from app.schemas import FeeConcessionUpdate, RefundApproveIn  # noqa: E402

SCHOOL = uuid.uuid4()


def _who(role: Role = Role.ACCOUNTANT) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=str(SCHOOL), role=role)


class _Result:
    def __init__(self, rows):
        self._rows = list(rows)

    def scalars(self):
        return self

    def scalar_one_or_none(self):
        return self._rows[0] if self._rows else None

    def first(self):
        return self._rows[0] if self._rows else None


class _DB:
    """Answers each SELECT by the table it reads."""

    def __init__(self, tables: dict, count: int = 0):
        self.tables, self.count = tables, count

    async def execute(self, stmt, *_a, **_k):
        sql = str(stmt.compile(dialect=postgresql.dialect()))
        for table, row in self.tables.items():
            if f"FROM {table}" in sql:
                return _Result([row])
        return _Result([])

    async def scalar(self, *_a, **_k):
        return self.count

    async def flush(self):
        pass

    async def commit(self):
        pass


@pytest.fixture
def trail(monkeypatch):
    written: list[dict] = []

    async def audit(_db, **kw):
        written.append(kw)

    async def allocate(_db, **_k):
        return "RF-00001"

    monkeypatch.setattr(fee_config, "record_audit", audit)
    monkeypatch.setattr(fee_config.numbering, "allocate", allocate)
    monkeypatch.setattr(payments, "record_audit", audit)
    return written


# --------------------------------------------------------------------------- refunds


def _refund(status: str, requested_by: str):
    row = types.SimpleNamespace(
        id=uuid.uuid4(), school_id=SCHOOL, refund_no=None, invoice_id=uuid.uuid4(), payment_id=None,
        student_id=None, amount=Decimal("2500"), reason="Overpaid", method="bank", reference=None,
        status=status, requested_by=uuid.UUID(requested_by), approved_by=None, approved_on=None,
        paid_on=None, notes=None,
    )
    invoice = types.SimpleNamespace(id=row.invoice_id, invoice_no="INV-1", student_name="Riya",
                                    amount=Decimal("10000"), amount_paid=Decimal("10000"),
                                    refunded=Decimal("0"), due_date=None, status="paid")
    return row, _DB({"fee_refunds": row, "invoices": invoice})


def _decide_refund(row, db, status, who):
    return asyncio.run(fee_config.decide_refund(str(row.id), RefundApproveIn(status=status), principal=who, db=db))


@pytest.mark.parametrize("before,step", [("requested", "approved"), ("approved", "paid")])
def test_the_requester_cannot_approve_or_pay_out_their_own_refund(trail, before, step):
    clerk = _who()
    row, db = _refund(before, clerk.user_id)
    with pytest.raises(ForbiddenError):
        _decide_refund(row, db, step, clerk)
    assert row.status == before and row.paid_on is None and trail == []


def test_a_second_person_approves_and_pays_it(trail):
    clerk = _who()
    row, db = _refund("requested", clerk.user_id)
    checker = _who()
    _decide_refund(row, db, "approved", checker)
    _decide_refund(row, db, "paid", checker)
    assert row.status == "paid" and row.refund_no == "RF-00001"
    assert [t["action"] for t in trail] == ["fee.refund.approved", "fee.refund.paid"]


def test_the_requester_may_still_withdraw_it_and_the_principal_may_do_both(trail):
    clerk = _who()
    row, db = _refund("requested", clerk.user_id)
    _decide_refund(row, db, "rejected", clerk)
    assert row.status == "rejected"
    head = _who(Role.PRINCIPAL)
    row, db = _refund("requested", head.user_id)
    _decide_refund(row, db, "approved", head)
    _decide_refund(row, db, "paid", head)
    assert row.status == "paid"


# --------------------------------------------------------------------------- concessions


def _award(created_by: str):
    award = types.SimpleNamespace(id=uuid.uuid4(), school_id=SCHOOL, student_id=uuid.uuid4(),
                                  concession_id=uuid.uuid4(), academic_year_id=None, status="pending",
                                  approved_by=None, approved_on=None, reason=None,
                                  created_by=uuid.UUID(created_by))
    concession = types.SimpleNamespace(id=award.concession_id, name="Staff ward waiver")
    return award, _DB({"student_concessions": award, "fee_concessions": concession})


def test_whoever_awarded_a_concession_cannot_approve_it(trail):
    clerk = _who()
    award, db = _award(clerk.user_id)
    with pytest.raises(ForbiddenError):
        asyncio.run(fee_config.decide_concession(str(award.id), RefundApproveIn(status="approved"),
                                                 principal=clerk, db=db))
    assert award.status == "pending" and trail == []


def test_a_second_person_or_the_principal_approves_it(trail):
    clerk = _who()
    award, db = _award(clerk.user_id)
    asyncio.run(fee_config.decide_concession(str(award.id), RefundApproveIn(status="approved"),
                                             principal=_who(), db=db))
    assert award.status == "approved"
    head = _who(Role.PRINCIPAL)
    award, db = _award(head.user_id)
    asyncio.run(fee_config.decide_concession(str(award.id), RefundApproveIn(status="approved"),
                                             principal=head, db=db))
    assert award.status == "approved"


def _concession():
    return types.SimpleNamespace(
        id=uuid.uuid4(), school_id=SCHOOL, code="SW", name="Staff ward waiver", kind="discount",
        value_type="percent", value=Decimal("100"), max_amount=Decimal("0"), component_id=None,
        academic_year_id=None, class_id=None, student_category=None, needs_approval=True,
        is_active=True, notes=None,
    )


def test_turning_approval_off_with_your_own_awards_waiting_counts_as_approving_them(trail):
    row = _concession()
    db = _DB({"fee_concessions": row}, count=1)  # one pending award, made by this clerk
    with pytest.raises(ForbiddenError):
        asyncio.run(fee_config.update_concession(str(row.id), FeeConcessionUpdate(needs_approval=False),
                                                 principal=_who(), db=db))
    assert row.needs_approval is True


def test_someone_else_or_the_principal_may_turn_it_off_and_it_is_recorded(trail):
    row = _concession()
    asyncio.run(fee_config.update_concession(str(row.id), FeeConcessionUpdate(needs_approval=False),
                                             principal=_who(), db=_DB({"fee_concessions": row}, count=0)))
    assert row.needs_approval is False
    assert trail[-1]["action"] == "fee.concession.approval_off"
    row = _concession()
    asyncio.run(fee_config.update_concession(str(row.id), FeeConcessionUpdate(needs_approval=False),
                                             principal=_who(Role.PRINCIPAL),
                                             db=_DB({"fee_concessions": row}, count=1)))
    assert row.needs_approval is False


# --------------------------------------------------------------------------- revert


@pytest.mark.parametrize("sent", [{}, {"reason": ""}, {"reason": "x"}])
def test_a_receipt_is_not_reverted_without_a_reason(sent):
    with pytest.raises(ValidationError):
        payments.RevertIn(**sent)


def test_the_reason_goes_into_the_audit_entry(monkeypatch, trail):
    inv = Invoice(id=uuid.uuid4(), school_id=SCHOOL, recipient_user_id=uuid.uuid4(), title="Term fee",
                  amount=Decimal("1500.00"), amount_paid=Decimal("1500.00"), status="paid")
    pay = Payment(id=uuid.uuid4(), school_id=SCHOOL, invoice_id=inv.id, amount=Decimal("1500.00"),
                  method="cash", status="success", receipt_no="REC-00042", created_at=datetime.now(UTC))

    async def lock(_db, _id, **_k):
        return inv

    async def get(_self, _id):
        return pay

    async def update(_self, obj, **kw):
        for k, v in kw.items():
            setattr(obj, k, v)
        return obj

    monkeypatch.setattr(payments, "_lock_invoice", lock)
    monkeypatch.setattr(payments.PaymentRepository, "get", get)
    monkeypatch.setattr(payments.PaymentRepository, "update", update)
    monkeypatch.setattr(payments.InvoiceRepository, "update", update)

    class _PayDB:
        async def execute(self, *_a, **_k):
            return _Result([pay])

        async def refresh(self, *_a, **_k):
            pass

    out = asyncio.run(payments.revert_payment(str(pay.id), payments.RevertIn(reason="Cheque entered twice"),
                                              principal=_who(), db=_PayDB()))
    assert out.status == "reverted" and inv.amount_paid == Decimal("0")
    assert trail[-1]["action"] == "fee.revert"
    assert "Cheque entered twice" in trail[-1]["summary"] and "REC-00042" in trail[-1]["summary"]
