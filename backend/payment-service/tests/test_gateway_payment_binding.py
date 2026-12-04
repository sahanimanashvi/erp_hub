"""Online payments are bound to the order they were made on, and credited once.

Security audit 2026-12, payments:

1. ``/verify`` was not bound to an order, invoice or amount. A valid Razorpay
   (order_id, payment_id, signature) triple from one small payment could be
   replayed against any other invoice and credited for THAT invoice's whole
   balance. The webhook likewise took the invoice from the payment's notes.
2. Nothing stopped a gateway payment being credited twice: no unique key on the
   gateway reference and no row lock on the invoice.

These tests drive the real route functions against an in-memory stand-in for
the three tables. Helpers that only exist since the fix are patched with
``raising=False`` so that, run against the old code, each test fails on the
behaviour (a payment credited where it must not be), not on a missing name.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import sys
import types
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError, ForbiddenError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402
from sqlalchemy.exc import IntegrityError  # noqa: E402

from app import gateway  # noqa: E402
from app.api.routes import payments  # noqa: E402
from app.models import Invoice, Payment  # noqa: E402

KEY, SECRET, WEBHOOK_SECRET = "rzp_test_key", "rzp_test_secret", "whsec_test"


def _live():
    return types.SimpleNamespace(
        payment_provider="razorpay", environment="production", razorpay_key_id=KEY,
        razorpay_key_secret=SECRET, razorpay_webhook_secret=WEBHOOK_SECRET, payments_allow_simulated=False,
    )


def _demo():
    return types.SimpleNamespace(
        payment_provider="simulated", environment="development", razorpay_key_id="",
        razorpay_key_secret="", razorpay_webhook_secret="", payments_allow_simulated=True,
    )


def _sig(order_id: str, payment_id: str) -> str:
    return hmac.new(SECRET.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()


class _Result:
    def __init__(self, rows):
        self._rows = list(rows)

    def scalars(self):
        return self

    def first(self):
        return self._rows[0] if self._rows else None

    def all(self):
        return list(self._rows)

    def __iter__(self):
        return iter(self._rows)


class _Nested:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


class World:
    """Invoices, gateway orders, payments and Razorpay's own records, in memory."""

    def __init__(self):
        self.school = uuid.uuid4()
        self.invoices: dict = {}
        self.orders: dict = {}
        self.payments: list = []
        self.added: list = []
        self.razorpay: dict = {}  # payment id -> what Razorpay says about it
        self.locks: list = []

    def invoice(self, amount, *, school=None) -> Invoice:
        inv = Invoice(id=uuid.uuid4(), school_id=school or self.school, recipient_user_id=uuid.uuid4(),
                      title="Term fee", amount=Decimal(amount), amount_paid=Decimal(0), status="pending")
        self.invoices[inv.id] = inv
        return inv

    def order(self, inv: Invoice, amount, *, gw="razorpay", school=None):
        o = types.SimpleNamespace(
            id=uuid.uuid4(), school_id=school or inv.school_id, invoice_id=inv.id, gateway=gw,
            order_id=("sim_order_" if gw == "simulated" else "order_") + uuid.uuid4().hex[:14],
            amount=Decimal(amount), amount_paise=int(Decimal(amount) * 100), currency="INR",
            status="created", gateway_payment_id=None, payment_id=None,
        )
        self.orders[o.order_id] = o
        return o

    def captured(self, order, *, paise=None, status="captured", order_id=None) -> str:
        pid = "pay_" + uuid.uuid4().hex[:14]
        self.razorpay[pid] = gateway.GatewayPayment(
            payment_id=pid, order_id=order_id or order.order_id, status=status,
            amount_paise=order.amount_paise if paise is None else paise, currency="INR",
        ) if hasattr(gateway, "GatewayPayment") else None
        return pid

    def credited(self, inv) -> list:
        return [p for p in self.payments if p.invoice_id in (inv.id, str(inv.id))]


class FakeDB:
    def __init__(self, world: World):
        self.w = world

    def add(self, obj):
        if isinstance(obj, Payment):
            obj.id = obj.id or uuid.uuid4()
            obj.created_at = obj.created_at or datetime.now(UTC)
            self.w.payments.append(obj)
        else:
            self.w.added.append(obj)

    async def flush(self):
        pass

    async def refresh(self, _obj):
        pass

    async def get(self, model, ident):
        if model is Invoice:
            return self.w.invoices.get(uuid.UUID(str(ident)))
        if model is Payment:
            return next((p for p in self.w.payments if str(p.id) == str(ident)), None)
        return None

    async def execute(self, *_a, **_k):  # only the pre-fix code reaches the database directly
        return _Result([])

    async def scalar(self, *_a, **_k):
        return "Green Valley School"

    def begin_nested(self):
        return _Nested()


@pytest.fixture
def world(monkeypatch):
    w = World()

    async def lock_invoice(_db, invoice_id, *, school_id=None):
        inv = w.invoices.get(uuid.UUID(str(invoice_id)))
        if inv is None or (school_id is not None and str(inv.school_id) != str(school_id)):
            return None
        w.locks.append(("invoice", inv.id))
        return inv

    async def order(_db, order_id, *, lock=False):
        if lock:
            w.locks.append(("order", order_id))
        return w.orders.get(order_id)

    async def gateway_payment(_db, *, school_id, gateway_name, reference):
        return next((p for p in w.payments if str(p.school_id) == str(school_id)
                     and p.gateway == gateway_name and p.reference == reference), None)

    async def fetch_payment(payment_id):
        return w.razorpay[payment_id]

    async def allocate(_db, **_k):
        return f"REC-{len(w.payments) + 1:05d}"

    async def nothing(*_a, **_k):
        return None

    async def may_see(*_a, **_k):
        return True

    monkeypatch.setattr(payments, "_lock_invoice", lock_invoice, raising=False)
    monkeypatch.setattr(payments, "_order", order, raising=False)
    monkeypatch.setattr(payments, "_gateway_payment", gateway_payment, raising=False)
    monkeypatch.setattr(gateway, "fetch_payment", fetch_payment, raising=False)
    monkeypatch.setattr(payments.numbering, "allocate", allocate)
    monkeypatch.setattr(payments, "record_audit", nothing)
    monkeypatch.setattr(payments, "_notify_payment", nothing)
    monkeypatch.setattr(payments, "may_see_invoice", may_see)
    monkeypatch.setattr(gateway, "_settings", _live)

    @asynccontextmanager
    async def system_session():
        yield FakeDB(w)

    monkeypatch.setattr(payments, "system_session", system_session)
    return w


def _parent(w: World) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=str(w.school), role=Role.PARENT)


def _verify(w: World, inv, order_id, payment_id=None, signature=None, principal=None):
    body = payments.VerifyIn(order_id=order_id, payment_id=payment_id, signature=signature)
    return asyncio.run(payments.verify_payment(str(inv.id), body, principal=principal or _parent(w), db=FakeDB(w)))


def _mode(monkeypatch, value):
    async def mode(*_a, **_k):
        return value

    monkeypatch.setattr(payments, "_school_mode", mode)


# --------------------------------------------------------------------------- 1. binding


def test_a_small_payment_cannot_be_replayed_to_settle_another_invoice(world, monkeypatch):
    _mode(monkeypatch, "live")
    small, big = world.invoice("1.00"), world.invoice("50000.00")
    order = world.order(small, "1.00")
    pid = world.captured(order)

    first = _verify(world, small, order.order_id, pid, _sig(order.order_id, pid))
    assert Decimal(first.amount) == Decimal("1.00") and small.status == "paid"

    with pytest.raises(ForbiddenError):
        _verify(world, big, order.order_id, pid, _sig(order.order_id, pid))
    assert big.amount_paid == 0 and big.status == "pending"
    assert world.credited(big) == []


def test_verify_refuses_an_order_this_server_never_opened(world, monkeypatch):
    _mode(monkeypatch, "live")
    inv = world.invoice("800.00")
    # A real, correctly signed Razorpay payment — on an order not recorded here.
    stray = types.SimpleNamespace(order_id="order_" + uuid.uuid4().hex[:14], amount_paise=80000)
    pid = "pay_" + uuid.uuid4().hex[:14]
    with pytest.raises(ForbiddenError):
        _verify(world, inv, stray.order_id, pid, _sig(stray.order_id, pid))
    assert inv.amount_paid == 0 and world.payments == []


def test_verify_refuses_an_order_from_another_school(world, monkeypatch):
    _mode(monkeypatch, "live")
    inv = world.invoice("800.00")
    order = world.order(inv, "800.00", school=uuid.uuid4())
    pid = world.captured(order)
    with pytest.raises(ForbiddenError):
        _verify(world, inv, order.order_id, pid, _sig(order.order_id, pid))
    assert inv.amount_paid == 0 and world.payments == []


@pytest.mark.parametrize("what", ["failed", "underpaid", "other_order"])
def test_verify_requires_razorpay_to_confirm_the_payment(world, monkeypatch, what):
    _mode(monkeypatch, "live")
    inv = world.invoice("800.00")
    order = world.order(inv, "800.00")
    if what == "failed":
        pid = world.captured(order, status="failed")
    elif what == "underpaid":
        pid = world.captured(order, paise=100)
    else:
        pid = world.captured(order, order_id="order_" + uuid.uuid4().hex[:14])
    # The browser's signature is valid for (order, payment) either way.
    with pytest.raises(ForbiddenError):
        _verify(world, inv, order.order_id, pid, _sig(order.order_id, pid))
    assert inv.amount_paid == 0 and world.payments == []


def test_verify_credits_the_order_amount_not_the_balance_at_verify_time(world, monkeypatch):
    _mode(monkeypatch, "live")
    inv = world.invoice("400.00")
    order = world.order(inv, "400.00")
    inv.amount = Decimal("10400.00")  # a fine landed after the order was opened
    pid = world.captured(order)
    out = _verify(world, inv, order.order_id, pid, _sig(order.order_id, pid))
    assert Decimal(out.amount) == Decimal("400.00")
    assert inv.amount_paid == Decimal("400.00") and inv.status == "partial"


def test_verify_is_idempotent_and_never_credits_twice(world, monkeypatch):
    _mode(monkeypatch, "live")
    inv = world.invoice("1000.00")
    order = world.order(inv, "600.00")  # a part payment, so a second credit would fit
    pid = world.captured(order)
    a = _verify(world, inv, order.order_id, pid, _sig(order.order_id, pid))
    b = _verify(world, inv, order.order_id, pid, _sig(order.order_id, pid))
    assert a.id == b.id
    assert len(world.credited(inv)) == 1 and inv.amount_paid == Decimal("600.00")
    # A second payment on an order that is already settled is not credited either.
    pid2 = world.captured(order)
    c = _verify(world, inv, order.order_id, pid2, _sig(order.order_id, pid2))
    assert c.id == a.id and inv.amount_paid == Decimal("600.00")


def test_simulated_verify_is_one_payment_per_order_whatever_the_client_sends(world, monkeypatch):
    monkeypatch.setattr(gateway, "_settings", _demo)
    _mode(monkeypatch, "demo")
    inv = world.invoice("1000.00")
    order = world.order(inv, "300.00", gw="simulated")
    _verify(world, inv, order.order_id, "sim_a")
    _verify(world, inv, order.order_id, "sim_b")
    _verify(world, inv, order.order_id)
    assert len(world.credited(inv)) == 1 and inv.amount_paid == Decimal("300.00")
    assert world.payments[0].reference == f"sim_{order.order_id}"


def test_a_simulated_order_is_not_honoured_once_the_school_is_live(world, monkeypatch):
    _mode(monkeypatch, "live")
    inv = world.invoice("1000.00")
    order = world.order(inv, "1000.00", gw="simulated")
    with pytest.raises(payments.OnlinePaymentUnavailable):
        _verify(world, inv, order.order_id, f"sim_{order.order_id}")
    assert world.payments == []


def test_create_order_records_what_the_order_is_for(world, monkeypatch):
    _mode(monkeypatch, "live")
    inv = world.invoice("2500.00")
    inv.amount_paid = Decimal("500.00")

    async def payable(invoice, *_a, **_k):
        return invoice

    async def rzp_order(*, amount, receipt, notes):
        return gateway.Order(order_id="order_ABCDEF123456", amount_paise=int(amount * 100), currency="INR",
                             key_id=KEY, provider="razorpay")

    async def get(_self, _id):
        return inv

    monkeypatch.setattr(payments, "_guard_payable", payable)
    monkeypatch.setattr(payments.InvoiceRepository, "get", get)
    monkeypatch.setattr(gateway, "create_order", rzp_order)
    principal = _parent(world)
    out = asyncio.run(payments.create_order(str(inv.id), principal=principal, db=FakeDB(world)))
    assert out.order_id == "order_ABCDEF123456" and out.amount == 200000

    rows = [o for o in world.added if type(o).__name__ == "PaymentOrder"]
    assert len(rows) == 1
    row = rows[0]
    assert (row.order_id, row.invoice_id, str(row.school_id)) == ("order_ABCDEF123456", inv.id, str(world.school))
    assert (row.gateway, Decimal(row.amount), row.amount_paise, row.status) == ("razorpay", Decimal("2000.00"), 200000, "created")


# --------------------------------------------------------------------------- webhook


class _Request:
    def __init__(self, raw: bytes):
        self._raw = raw

    async def body(self):
        return self._raw


def _webhook(world, *, order_id, payment_id, paise, notes_invoice=None):
    raw = json.dumps({
        "event": "payment.captured",
        "payload": {"payment": {"entity": {
            "id": payment_id, "order_id": order_id, "amount": paise, "currency": "INR", "status": "captured",
            "notes": {"invoice_id": str(notes_invoice) if notes_invoice else ""},
        }}},
    }).encode()
    sig = hmac.new(WEBHOOK_SECRET.encode(), raw, hashlib.sha256).hexdigest()
    return asyncio.run(payments.razorpay_webhook(_Request(raw), x_razorpay_signature=sig))


def test_webhook_takes_the_invoice_from_our_order_not_from_the_notes(world):
    mine, victim = world.invoice("100.00"), world.invoice("90000.00")
    order = world.order(mine, "100.00")
    pid = world.captured(order)
    _webhook(world, order_id=order.order_id, payment_id=pid, paise=10000, notes_invoice=victim.id)
    assert victim.amount_paid == 0 and world.credited(victim) == []
    assert mine.amount_paid == Decimal("100.00")


def test_webhook_ignores_an_amount_that_is_not_the_orders(world):
    inv = world.invoice("90000.00")
    order = world.order(inv, "90000.00")
    pid = world.captured(order, paise=100)
    out = _webhook(world, order_id=order.order_id, payment_id=pid, paise=100, notes_invoice=inv.id)
    assert inv.amount_paid == 0 and world.payments == []
    assert out.get("ignored")


def test_webhook_ignores_an_order_we_never_opened(world):
    inv = world.invoice("500.00")
    out = _webhook(world, order_id="order_" + uuid.uuid4().hex[:14], payment_id="pay_" + uuid.uuid4().hex[:14],
                   paise=50000, notes_invoice=inv.id)
    assert inv.amount_paid == 0 and world.payments == []
    assert out.get("ignored")


def test_verify_and_webhook_share_one_apply_and_credit_once(world, monkeypatch):
    _mode(monkeypatch, "live")
    inv = world.invoice("1000.00")
    order = world.order(inv, "700.00")
    pid = world.captured(order)
    _verify(world, inv, order.order_id, pid, _sig(order.order_id, pid))
    out = _webhook(world, order_id=order.order_id, payment_id=pid, paise=70000, notes_invoice=inv.id)
    assert out.get("duplicate") is True
    assert len(world.credited(inv)) == 1 and inv.amount_paid == Decimal("700.00")
    # And the other way round: the webhook first, then the browser comes back.
    inv2 = world.invoice("1000.00")
    order2 = world.order(inv2, "700.00")
    pid2 = world.captured(order2)
    _webhook(world, order_id=order2.order_id, payment_id=pid2, paise=70000)
    again = _verify(world, inv2, order2.order_id, pid2, _sig(order2.order_id, pid2))
    assert len(world.credited(inv2)) == 1 and str(again.id) == str(world.credited(inv2)[0].id)


# --------------------------------------------------------------------------- 2. double credit


def test_apply_gateway_payment_locks_invoice_then_order(world):
    inv = world.invoice("1000.00")
    order = world.order(inv, "1000.00")
    payment, created = asyncio.run(payments._apply_gateway_payment(
        FakeDB(world), order=order, gateway_payment_id="pay_AAAAAAAAAAAAAA", paid_by=None))
    assert created and payment.gateway == "razorpay" and payment.reference == "pay_AAAAAAAAAAAAAA"
    assert world.locks[:2] == [("invoice", inv.id), ("order", order.order_id)]
    assert order.status == "paid" and order.payment_id == payment.id


def test_a_concurrent_writer_hitting_the_unique_index_gets_the_winners_payment(world, monkeypatch):
    inv = world.invoice("1000.00")
    order = world.order(inv, "1000.00")
    winner = Payment(id=uuid.uuid4(), school_id=world.school, invoice_id=inv.id, amount=Decimal("1000.00"),
                     method="online", reference="pay_BBBBBBBBBBBBBB", gateway="razorpay", status="success",
                     created_at=datetime.now(UTC))
    calls = {"n": 0}

    async def gateway_payment(_db, *, school_id, gateway_name, reference):
        calls["n"] += 1
        return None if calls["n"] == 1 else winner  # committed between our check and our insert

    async def insert(*_a, **_k):
        raise IntegrityError("INSERT INTO payments", {}, Exception("uq_payments_gateway_reference"))

    monkeypatch.setattr(payments, "_gateway_payment", gateway_payment)
    monkeypatch.setattr(payments, "_apply_payment", insert)
    payment, created = asyncio.run(payments._apply_gateway_payment(
        FakeDB(world), order=order, gateway_payment_id="pay_BBBBBBBBBBBBBB", paid_by=None))
    assert payment is winner and created is False
    assert order.status == "created"  # this attempt changed nothing


def test_gateway_payments_carry_a_database_unique_key():
    idx = {i.name: i for i in Payment.__table__.indexes}["uq_payments_gateway_reference"]
    assert idx.unique and [c.name for c in idx.columns] == ["school_id", "gateway", "reference"]
    assert "gateway IS NOT NULL" in str(idx.dialect_options["postgresql"]["where"])
    from app.models import PaymentOrder

    assert PaymentOrder.__table__.c.order_id.unique


# --------------------------------------------------------------------------- the row lock


class LockDB(FakeDB):
    """Answers SELECT … FOR UPDATE with the row as the database has it now."""

    def __init__(self, world, fresh):
        super().__init__(world)
        self.fresh = fresh
        self.statements: list = []

    async def execute(self, stmt, *_a, **_k):
        self.statements.append(stmt)
        entity = stmt.column_descriptions[0]["entity"] if hasattr(stmt, "column_descriptions") else None
        return _Result([self.fresh[entity]] if entity in self.fresh else [])

    def sql(self) -> list[str]:
        return [str(s.compile(dialect=postgresql.dialect())) for s in self.statements]


def _patch_side_effects(monkeypatch):
    async def allocate(_db, **_k):
        return "REC-00001"

    async def nothing(*_a, **_k):
        return None

    async def may_see(*_a, **_k):
        return True

    monkeypatch.setattr(payments.numbering, "allocate", allocate)
    monkeypatch.setattr(payments, "record_audit", nothing)
    monkeypatch.setattr(payments, "_notify_payment", nothing)
    monkeypatch.setattr(payments, "may_see_invoice", may_see)


def test_counter_payment_checks_the_balance_under_a_row_lock(monkeypatch):
    _patch_side_effects(monkeypatch)
    w = World()
    stale = w.invoice("1000.00")  # what this request loaded: nothing paid
    fresh = Invoice(id=stale.id, school_id=w.school, recipient_user_id=stale.recipient_user_id, title="Term fee",
                    amount=Decimal("1000.00"), amount_paid=Decimal("800.00"), status="partial")
    db = LockDB(w, {Invoice: fresh})
    manager = Principal(user_id=str(uuid.uuid4()), school_id=str(w.school), role=Role.ACCOUNTANT)
    with pytest.raises(AppError, match="exceeds"):
        asyncio.run(payments.pay_invoice(str(stale.id), payments.PaymentCreate(amount=Decimal("500"), method="cash"),
                                          principal=manager, db=db))
    assert w.payments == []
    assert any("FOR UPDATE" in s and "invoices" in s for s in db.sql())


def test_apply_payment_adds_to_the_locked_balance_not_a_stale_copy(monkeypatch):
    _patch_side_effects(monkeypatch)
    w = World()
    stale = w.invoice("1000.00")
    fresh = Invoice(id=stale.id, school_id=w.school, recipient_user_id=stale.recipient_user_id, title="Term fee",
                    amount=Decimal("1000.00"), amount_paid=Decimal("800.00"), status="partial")
    db = LockDB(w, {Invoice: fresh})
    asyncio.run(payments._apply_payment(db, invoice=stale, amount=Decimal("200.00"), method="cash", reference=None,
                                        school_id=str(w.school), paid_by=None))
    assert fresh.amount_paid == Decimal("1000.00") and fresh.status == "paid"  # not 200 / partial
    assert any("FOR UPDATE" in s and "invoices" in s for s in db.sql())


def test_reverting_twice_takes_the_money_off_once(monkeypatch):
    _patch_side_effects(monkeypatch)
    w = World()
    inv = w.invoice("1500.00")
    # Two receipts, 1000 + 500; the first click already reverted the 1000.
    inv.amount_paid, inv.status = Decimal("500.00"), "partial"
    stale = Payment(id=uuid.uuid4(), school_id=w.school, invoice_id=inv.id, amount=Decimal("1000.00"),
                    method="cash", status="success", created_at=datetime.now(UTC))
    w.payments.append(stale)
    fresh = Payment(id=stale.id, school_id=w.school, invoice_id=inv.id, amount=Decimal("1000.00"),
                    method="cash", status="reverted", created_at=stale.created_at)
    db = LockDB(w, {Invoice: inv, Payment: fresh})
    manager = Principal(user_id=str(uuid.uuid4()), school_id=str(w.school), role=Role.ACCOUNTANT)
    out = asyncio.run(payments.revert_payment(str(stale.id), payments.RevertIn(reason="Entered twice"),
                                              principal=manager, db=db))
    assert out.status == "reverted" and inv.amount_paid == Decimal("500.00")  # the 500 receipt still counts
    assert sum("FOR UPDATE" in s for s in db.sql()) >= 2
