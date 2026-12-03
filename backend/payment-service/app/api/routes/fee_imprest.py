"""Student imprest accounts: money a family leaves with the school for a child's
small expenses (trips, stationery, events, pocket money in the hostel).

Three kinds of entry: a deposit (money in, with a receipt), a charge (the school
takes something from it, with what for) and a refund (money given back). The
balance is deposits less charges and refunds, and may never go below nothing: a
charge or refund larger than the balance is refused. A wrong entry is cancelled
with a reason, never deleted; cancelling a deposit is refused if it would leave the
account short. Deposits and refunds reach the ledger as money held for families
(Student Imprest Deposits), charges as income.
"""

from __future__ import annotations

from datetime import date as date_cls
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common import numbering
from skolar_common.audit import record_audit
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require

router = APIRouter(prefix="/api/payments/imprest", tags=["fee-imprest"])

_manage = require(Permission.FEE_MANAGE)


class EntryIn(BaseModel):
    kind: str = Field(pattern=r"^(deposit|charge|refund)$")
    amount: Decimal = Field(gt=0, le=Decimal("10000000"))
    method: str | None = Field(default=None, pattern=r"^(cash|card|upi|bank|online|cheque)$")
    reference: str | None = Field(default=None, max_length=120)
    description: str | None = Field(default=None, max_length=300)
    entry_date: date_cls | None = None


class CancelIn(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


def _f(v: Any) -> float:
    return round(float(v or 0), 2)


async def _balance(db: AsyncSession, student_id: str) -> Decimal:
    v = (await db.execute(text(
        "SELECT COALESCE(SUM(CASE WHEN kind = 'deposit' THEN amount ELSE -amount END),0) FROM imprest_entries "
        "WHERE student_id = CAST(:s AS uuid) AND status = 'posted'"), {"s": student_id})).scalar_one()
    return Decimal(str(v))


async def _student(db: AsyncSession, student_id: str) -> Any:
    r = (await db.execute(text(
        "SELECT id::text, first_name, last_name, admission_no FROM students WHERE id = CAST(:s AS uuid)"), {"s": student_id})).first()
    if r is None:
        raise NotFoundError("Student not found")
    return r


@router.get("")
async def accounts(
    q: str | None = None,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Every student with an imprest account (any entry), with the balance."""
    sql = ("SELECT e.student_id::text AS sid, MAX(e.student_name) AS name, s.admission_no, "
           "COALESCE(SUM(CASE WHEN e.status = 'posted' THEN CASE WHEN e.kind = 'deposit' THEN e.amount ELSE -e.amount END END),0) AS bal, "
           "MAX(e.entry_date) AS last_on FROM imprest_entries e LEFT JOIN students s ON s.id = e.student_id")
    p: dict = {}
    if q and q.strip():
        sql += " WHERE e.student_name ILIKE :q OR s.admission_no ILIKE :q"
        p["q"] = f"%{q.strip()}%"
    rows = (await db.execute(text(sql + " GROUP BY e.student_id, s.admission_no ORDER BY MAX(e.student_name)"), p)).all()
    return [{"student_id": r.sid, "name": r.name, "admission_no": r.admission_no, "balance": _f(r.bal),
             "last_entry": r.last_on.isoformat() if r.last_on else None} for r in rows]


@router.get("/{student_id}")
async def statement(student_id: str, _: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    st = await _student(db, student_id)
    rows = (await db.execute(text(
        "SELECT id::text, kind, amount, method, reference, description, entry_date, receipt_no, status, cancelled_reason "
        "FROM imprest_entries WHERE student_id = CAST(:s AS uuid) ORDER BY entry_date, created_at"), {"s": student_id})).all()
    running, out = Decimal(0), []
    for r in rows:
        if r.status == "posted":
            running += Decimal(str(r.amount)) if r.kind == "deposit" else -Decimal(str(r.amount))
        out.append({"id": r.id, "kind": r.kind, "amount": _f(r.amount), "method": r.method, "reference": r.reference,
                    "description": r.description, "entry_date": r.entry_date.isoformat(), "receipt_no": r.receipt_no,
                    "status": r.status, "cancelled_reason": r.cancelled_reason, "balance": _f(running)})
    return {"student_id": st.id, "name": f"{st.first_name} {st.last_name or ''}".strip(), "admission_no": st.admission_no,
            "balance": _f(running), "entries": out}


@router.post("/{student_id}", status_code=status.HTTP_201_CREATED)
async def add_entry(student_id: str, body: EntryIn, principal: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    st = await _student(db, student_id)
    sid = active_school_id(principal)
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"imprest:{student_id}"})
    if body.kind in ("deposit", "refund") and not body.method:
        raise ValidationError("Say how the money was paid")
    if body.kind == "charge" and not (body.description or "").strip():
        raise ValidationError("Say what the charge is for")
    bal = await _balance(db, student_id)
    if body.kind != "deposit" and body.amount > bal:
        raise ValidationError(f"The balance is only Rs {bal}")
    on = body.entry_date or date_cls.today()
    if on > date_cls.today():
        raise ValidationError("The date is in the future")
    receipt = await numbering.allocate(db, school_id=sid, doc_type="imprest") if body.kind == "deposit" else None
    name = f"{st.first_name} {st.last_name or ''}".strip()
    eid = (await db.execute(text(
        "INSERT INTO imprest_entries (school_id, student_id, student_name, kind, amount, method, reference, description, entry_date, "
        "receipt_no, created_by) VALUES (:sch, CAST(:s AS uuid), :n, :k, :a, :m, :r, :d, :on, :rec, :by) RETURNING id::text"
    ), {"sch": sid, "s": student_id, "n": name, "k": body.kind, "a": body.amount, "m": body.method if body.kind != "charge" else None,
        "r": (body.reference or "").strip() or None, "d": (body.description or "").strip() or None, "on": on, "rec": receipt,
        "by": principal.user_id})).scalar_one()
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action=f"imprest.{body.kind}", entity_type="student",
                       entity_id=student_id, summary=f"Imprest {body.kind} Rs {body.amount} for {name}" + (f" ({receipt})" if receipt else ""))
    return {"id": eid, "receipt_no": receipt, **(await statement(student_id, principal, db))}


@router.post("/entries/{entry_id}/cancel")
async def cancel_entry(entry_id: str, body: CancelIn, principal: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    e = (await db.execute(text(
        "SELECT id::text, student_id::text AS sid, kind, amount, status FROM imprest_entries WHERE id = CAST(:id AS uuid)"), {"id": entry_id})).first()
    if e is None:
        raise NotFoundError("Entry not found")
    if e.status != "posted":
        raise ValidationError("This entry is already cancelled")
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"imprest:{e.sid}"})
    if e.kind == "deposit" and await _balance(db, e.sid) < Decimal(str(e.amount)):
        raise ValidationError("Cancelling this deposit would leave the account short; cancel the charges first")
    await db.execute(text(
        "UPDATE imprest_entries SET status = 'cancelled', cancelled_reason = :r, updated_at = now() WHERE id = CAST(:id AS uuid)"
    ), {"r": body.reason.strip(), "id": entry_id})
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="imprest.cancel",
                       entity_type="student", entity_id=e.sid, summary=f"Cancelled imprest {e.kind} Rs {e.amount}: {body.reason.strip()}")
    return await statement(e.sid, principal, db)
