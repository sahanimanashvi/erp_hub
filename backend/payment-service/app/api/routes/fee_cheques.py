"""Cheques handed in for fees, most of them post-dated.

A cheque is entered against an invoice the day it is received, dated whenever the
family dated it. It sits in the register until it is deposited, then it clears or
it bounces:

  received   in the school's hands; due to be banked on its date
  deposited  banked, waiting to clear
  cleared    the money is in: the payment is recorded against the invoice (method
             cheque, the cheque number as reference, paid on the clearing date)
             and a receipt is issued, exactly as at the counter
  bounced    dishonoured: if it had been recorded as cleared, that payment is
             reversed and the invoice owes it again; a bounce charge, when the
             school levies one, is raised as an invoice of its own
  returned   handed back uncashed (replaced, or the fee was paid another way)

The register's view shows what is due to be banked this week, what is overdue for
banking, and what is waiting to clear.
"""

from __future__ import annotations

from datetime import date as date_cls
from datetime import timedelta
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common import numbering
from skolar_common.audit import record_audit
from skolar_common.exceptions import AppError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.routes.fees import _bill_to
from app.api.routes.payments import _apply_payment, _lock_invoice, _status_for
from app.repositories import InvoiceRepository, PaymentRepository

router = APIRouter(prefix="/api/payments/cheques", tags=["fee-cheques"])

_manage = require(Permission.FEE_MANAGE)


class ChequeIn(BaseModel):
    invoice_id: str
    cheque_no: str = Field(min_length=3, max_length=20, pattern=r"^[0-9A-Za-z-]+$")
    bank_name: str = Field(min_length=2, max_length=120)
    branch: str | None = Field(default=None, max_length=120)
    amount: Decimal = Field(gt=0, le=Decimal("100000000"))
    cheque_date: date_cls
    received_on: date_cls | None = None
    notes: str | None = Field(default=None, max_length=500)


class DepositIn(BaseModel):
    deposited_on: date_cls | None = None
    deposit_account: str | None = Field(default=None, max_length=120)


class ClearIn(BaseModel):
    cleared_on: date_cls | None = None


class BounceIn(BaseModel):
    bounced_on: date_cls | None = None
    reason: str = Field(min_length=2, max_length=300)
    charge: Decimal = Field(default=Decimal(0), ge=0, le=Decimal("100000"))


class ReturnIn(BaseModel):
    reason: str = Field(min_length=2, max_length=300)


_COLS = ("c.id::text AS id, c.invoice_id::text AS invoice_id, c.student_id::text AS student_id, c.student_name, c.cheque_no, c.bank_name, "
         "c.branch, c.amount, c.cheque_date, c.received_on, c.status, c.deposited_on, c.deposit_account, c.cleared_on, "
         "c.payment_id::text AS payment_id, c.bounced_on, c.bounce_reason, c.bounce_charge, c.bounce_invoice_id::text AS bounce_invoice_id, "
         "c.notes, i.title AS invoice_title, i.invoice_no, p.receipt_no")


def _iso(v: Any) -> str | None:
    return v.isoformat() if v else None


def _out(r: Any) -> dict:
    return {
        "id": r.id, "invoice_id": r.invoice_id, "student_id": r.student_id, "student_name": r.student_name, "cheque_no": r.cheque_no,
        "bank_name": r.bank_name, "branch": r.branch, "amount": float(r.amount), "cheque_date": _iso(r.cheque_date),
        "received_on": _iso(r.received_on), "status": r.status, "deposited_on": _iso(r.deposited_on), "deposit_account": r.deposit_account,
        "cleared_on": _iso(r.cleared_on), "payment_id": r.payment_id, "receipt_no": r.receipt_no, "bounced_on": _iso(r.bounced_on),
        "bounce_reason": r.bounce_reason, "bounce_charge": float(r.bounce_charge or 0), "bounce_invoice_id": r.bounce_invoice_id,
        "notes": r.notes, "invoice_title": r.invoice_title, "invoice_no": r.invoice_no,
    }


async def _get(db: AsyncSession, cid: str, *, lock: bool = False) -> Any:
    """One cheque. ``lock`` holds the cheque row until the transaction ends, so
    two Clear (or Bounce) clicks act one after the other: the second sees the
    status the first left and is refused, instead of both recording the money."""
    r = (await db.execute(text(
        f"SELECT {_COLS} FROM fee_cheques c LEFT JOIN invoices i ON i.id = c.invoice_id LEFT JOIN payments p ON p.id = c.payment_id "
        "WHERE c.id = CAST(:id AS uuid)" + (" FOR UPDATE OF c" if lock else "")), {"id": cid})).first()
    if r is None:
        raise NotFoundError("Cheque not found")
    return r


@router.get("")
async def list_cheques(
    status_filter: str | None = Query(default=None, alias="status", pattern=r"^(received|deposited|cleared|bounced|returned|open)$"),
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    q: str | None = None,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    where, p = ["TRUE"], {}
    if status_filter == "open":
        where.append("c.status IN ('received','deposited')")
    elif status_filter:
        where.append("c.status = :st")
        p["st"] = status_filter
    if date_from:
        where.append("c.cheque_date >= :f")
        p["f"] = date_from
    if date_to:
        where.append("c.cheque_date <= :t")
        p["t"] = date_to
    if q and q.strip():
        where.append("(c.cheque_no ILIKE :q OR c.student_name ILIKE :q OR c.bank_name ILIKE :q)")
        p["q"] = f"%{q.strip()}%"
    rows = (await db.execute(text(
        f"SELECT {_COLS} FROM fee_cheques c LEFT JOIN invoices i ON i.id = c.invoice_id LEFT JOIN payments p ON p.id = c.payment_id "
        f"WHERE {' AND '.join(where)} ORDER BY c.cheque_date, c.created_at LIMIT 1000"), p)).all()
    today = date_cls.today()
    week = today + timedelta(days=7)
    s = (await db.execute(text(
        "SELECT "
        "COUNT(*) FILTER (WHERE status = 'received' AND cheque_date <= :t) AS overdue_n, "
        "COALESCE(SUM(amount) FILTER (WHERE status = 'received' AND cheque_date <= :t),0) AS overdue_amt, "
        "COUNT(*) FILTER (WHERE status = 'received' AND cheque_date > :t AND cheque_date <= :w) AS week_n, "
        "COALESCE(SUM(amount) FILTER (WHERE status = 'received' AND cheque_date > :t AND cheque_date <= :w),0) AS week_amt, "
        "COUNT(*) FILTER (WHERE status = 'deposited') AS clearing_n, COALESCE(SUM(amount) FILTER (WHERE status = 'deposited'),0) AS clearing_amt, "
        "COUNT(*) FILTER (WHERE status = 'received') AS held_n, COALESCE(SUM(amount) FILTER (WHERE status = 'received'),0) AS held_amt, "
        "COUNT(*) FILTER (WHERE status = 'bounced') AS bounced_n "
        "FROM fee_cheques"), {"t": today, "w": week})).one()
    return {
        "items": [_out(r) for r in rows],
        "summary": {
            "to_bank_now": {"count": int(s.overdue_n), "amount": float(s.overdue_amt)},
            "due_this_week": {"count": int(s.week_n), "amount": float(s.week_amt)},
            "waiting_to_clear": {"count": int(s.clearing_n), "amount": float(s.clearing_amt)},
            "held": {"count": int(s.held_n), "amount": float(s.held_amt)},
            "bounced": int(s.bounced_n),
        },
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def receive_cheque(body: ChequeIn, principal: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    inv = await InvoiceRepository(db).get(body.invoice_id)
    if inv is None:
        raise NotFoundError("Invoice not found")
    if inv.status in ("paid", "cancelled"):
        raise ValidationError(f"This invoice is {inv.status}")
    balance = Decimal(inv.amount) - Decimal(inv.amount_paid)
    held = Decimal(str((await db.execute(text(
        "SELECT COALESCE(SUM(amount),0) FROM fee_cheques WHERE invoice_id = CAST(:i AS uuid) AND status IN ('received','deposited')"
    ), {"i": body.invoice_id})).scalar_one()))
    if body.amount > balance - held:
        raise ValidationError(f"The cheque is more than is owed: Rs {balance} outstanding, Rs {held} already in cheques")
    dup = (await db.execute(text(
        "SELECT 1 FROM fee_cheques WHERE cheque_no = :n AND lower(bank_name) = lower(:b) AND status <> 'returned'"
    ), {"n": body.cheque_no.strip(), "b": body.bank_name.strip()})).first()
    if dup:
        raise ValidationError(f"Cheque {body.cheque_no} on {body.bank_name} is already in the register")
    cid = (await db.execute(text(
        "INSERT INTO fee_cheques (school_id, invoice_id, student_id, student_name, cheque_no, bank_name, branch, amount, cheque_date, "
        "received_on, notes, created_by) VALUES (:s, CAST(:i AS uuid), :st, :sn, :n, :b, :br, :a, :cd, :ro, :notes, :by) RETURNING id::text"
    ), {"s": active_school_id(principal), "i": body.invoice_id, "st": inv.student_id, "sn": inv.student_name, "n": body.cheque_no.strip(),
        "b": body.bank_name.strip(), "br": (body.branch or "").strip() or None, "a": body.amount, "cd": body.cheque_date,
        "ro": body.received_on or date_cls.today(), "notes": (body.notes or "").strip() or None, "by": principal.user_id})).scalar_one()
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="fee.cheque_received",
                       entity_type="invoice", entity_id=inv.id, summary=f"Cheque {body.cheque_no} ({body.bank_name}) Rs {body.amount} dated {body.cheque_date}")
    return _out(await _get(db, cid))


@router.post("/{cheque_id}/deposit")
async def deposit(cheque_id: str, body: DepositIn, _: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _get(db, cheque_id)
    if c.status != "received":
        raise ValidationError(f"This cheque is {c.status}")
    on = body.deposited_on or date_cls.today()
    if on < c.cheque_date:
        raise ValidationError(f"The cheque is dated {c.cheque_date}; it cannot be banked before then")
    await db.execute(text(
        "UPDATE fee_cheques SET status = 'deposited', deposited_on = :d, deposit_account = :a, updated_at = now() WHERE id = CAST(:id AS uuid)"
    ), {"d": on, "a": (body.deposit_account or "").strip() or None, "id": cheque_id})
    return _out(await _get(db, cheque_id))


@router.post("/{cheque_id}/clear")
async def clear(cheque_id: str, body: ClearIn, principal: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _get(db, cheque_id, lock=True)
    if c.status not in ("received", "deposited"):
        raise ValidationError(f"This cheque is {c.status}")
    on = body.cleared_on or date_cls.today()
    if on < c.cheque_date:
        raise ValidationError(f"The cheque is dated {c.cheque_date}; it cannot clear before then")
    inv = await _lock_invoice(db, c.invoice_id) if c.invoice_id else None
    if inv is None or inv.status in ("paid", "cancelled"):
        raise AppError("The invoice is no longer open to pay; return the cheque instead")
    balance = Decimal(inv.amount) - Decimal(inv.amount_paid)
    if Decimal(str(c.amount)) > balance:
        raise AppError(f"The invoice now owes Rs {balance}, less than this cheque")
    pay = await _apply_payment(db, invoice=inv, amount=Decimal(str(c.amount)), method="cheque",
                               reference=f"Chq {c.cheque_no} {c.bank_name}"[:120], school_id=active_school_id(principal), paid_by=principal.user_id)
    pay.paid_on = on
    await db.flush()
    await db.execute(text(
        "UPDATE fee_cheques SET status = 'cleared', cleared_on = :d, deposited_on = COALESCE(deposited_on, :d), payment_id = CAST(:p AS uuid), "
        "updated_at = now() WHERE id = CAST(:id AS uuid)"), {"d": on, "p": str(pay.id), "id": cheque_id})
    return _out(await _get(db, cheque_id))


@router.post("/{cheque_id}/bounce")
async def bounce(cheque_id: str, body: BounceIn, principal: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _get(db, cheque_id, lock=True)
    if c.status not in ("received", "deposited", "cleared"):
        raise ValidationError(f"This cheque is {c.status}")
    sid = active_school_id(principal)
    if c.status == "cleared" and c.payment_id:
        # Recorded as paid, now dishonoured: the payment comes back off the invoice
        # (locked and re-read, so it comes off the balance as it is now).
        inv = await _lock_invoice(db, c.invoice_id) if c.invoice_id else None
        pay = await PaymentRepository(db).get(c.payment_id)
        if pay is not None and pay.status == "success" and inv is not None:
            new_paid = max(Decimal(inv.amount_paid) - Decimal(pay.amount), Decimal(0))
            await PaymentRepository(db).update(pay, status="reverted")
            await InvoiceRepository(db).update(inv, amount_paid=new_paid,
                                               status=inv.status if inv.status == "cancelled" else _status_for(Decimal(inv.amount), new_paid))
    charge_id = None
    if body.charge > 0 and c.student_id:
        inv = await InvoiceRepository(db).create(
            school_id=sid, recipient_user_id=await _bill_to(db, c.student_id, principal.user_id), student_id=c.student_id,
            student_name=c.student_name, title=f"Cheque bounce charge (Chq {c.cheque_no})", amount=body.charge, subtotal=body.charge,
            due_date=date_cls.today() + timedelta(days=7), issued_on=date_cls.today(),
            invoice_no=await numbering.allocate(db, school_id=sid, doc_type="invoice"), issued_by=principal.user_id,
        )
        charge_id = str(inv.id)
    await db.execute(text(
        "UPDATE fee_cheques SET status = 'bounced', bounced_on = :d, bounce_reason = :r, bounce_charge = :c, "
        "bounce_invoice_id = CAST(:ci AS uuid), updated_at = now() WHERE id = CAST(:id AS uuid)"
    ), {"d": body.bounced_on or date_cls.today(), "r": body.reason.strip(), "c": body.charge, "ci": charge_id, "id": cheque_id})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="fee.cheque_bounced", entity_type="invoice",
                       entity_id=c.invoice_id, summary=f"Cheque {c.cheque_no} ({c.bank_name}) Rs {c.amount} bounced: {body.reason.strip()}"
                       + (" (payment reversed)" if c.status == "cleared" else ""))
    return _out(await _get(db, cheque_id))


@router.post("/{cheque_id}/return")
async def give_back(cheque_id: str, body: ReturnIn, principal: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _get(db, cheque_id)
    if c.status != "received":
        raise ValidationError("Only a cheque not yet banked can be returned")
    note = " · ".join(x for x in (c.notes, f"Returned: {body.reason.strip()}") if x)
    await db.execute(text(
        "UPDATE fee_cheques SET status = 'returned', notes = :n, updated_at = now() WHERE id = CAST(:id AS uuid)"
    ), {"n": note[:500], "id": cheque_id})
    return _out(await _get(db, cheque_id))
