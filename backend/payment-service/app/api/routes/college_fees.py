"""College semester fees: what each semester of a programme costs, and billing a batch for it.

The fee plan prices fee components (Fees → Fee Heads: tuition, laboratory, examination…)
per semester of a programme. A batch may have its own price for a component, which then
replaces the programme's for that intake only.

Billing a batch for a semester raises one ordinary invoice per student studying in it,
a line per component, with the student's approved concessions (those not tied to a
school session or class) taken off. The invoice's period is "Semester 3 · BCOM 2026-29",
which is how a student is never billed twice for the same semester, and how the dues
report reads what each semester has cost and what is still owed.
"""

from __future__ import annotations

from datetime import date as date_cls
from datetime import timedelta
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from skolar_common import numbering
from skolar_common.audit import record_audit
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.routes.fee_config import approved_concessions
from app.api.routes.fees import _bill_to
from app.fee_engine import Charge, build_bill, money, payment_status
from app.models import Invoice, InvoiceItem

router = APIRouter(prefix="/api/payments/college-fees", tags=["college-fees"])

_read = require(Permission.FEE_READ)
_manage = require(Permission.FEE_MANAGE)


def _f(v: Any) -> float:
    return float(v or 0)


async def _programme(db: AsyncSession, programme_id: str) -> Any:
    p = (await db.execute(text("SELECT id::text AS id, name, code, total_semesters FROM college_programmes WHERE id = CAST(:p AS uuid)"),
                          {"p": programme_id})).first()
    if p is None:
        raise NotFoundError("Programme not found")
    return p


async def _batch(db: AsyncSession, batch_id: str) -> Any:
    b = (await db.execute(text(
        "SELECT b.id::text AS id, b.name, b.programme_id::text AS programme_id, b.current_semester, p.name AS programme, p.total_semesters "
        "FROM college_batches b JOIN college_programmes p ON p.id = b.programme_id WHERE b.id = CAST(:b AS uuid)"), {"b": batch_id})).first()
    if b is None:
        raise NotFoundError("Batch not found")
    return b


async def _lines(db: AsyncSession, programme_id: str, batch_id: str | None) -> list[Any]:
    """The programme's lines and, when a batch is given, that batch's own lines too."""
    return (await db.execute(text(
        "SELECT l.id::text AS id, l.batch_id::text AS batch_id, l.semester_no, l.component_id::text AS component_id, l.amount, "
        "c.name AS component, c.code, c.taxable, c.tax_rate, c.display_order FROM college_fee_lines l JOIN fee_components c ON c.id = l.component_id "
        "WHERE l.programme_id = CAST(:p AS uuid) AND (l.batch_id IS NULL OR l.batch_id = CAST(:b AS uuid)) ORDER BY l.semester_no, c.display_order, c.name"),
        {"p": programme_id, "b": batch_id})).all()


def _effective(lines: list[Any], semester_no: int) -> list[Any]:
    """A semester's fee for a batch: its own price for a component where it has one, else the programme's."""
    out: dict[str, Any] = {}
    for line in lines:
        if line.semester_no != semester_no:
            continue
        if line.batch_id or line.component_id not in out:
            out[line.component_id] = line
    return sorted(out.values(), key=lambda x: (x.display_order, x.component))


def _period(semester_no: int, batch_name: str) -> str:
    return f"Semester {semester_no} · {batch_name}"[:64]


# --------------------------------------------------------------------------- the fee plan

@router.get("/plan")
async def get_plan(programme_id: str, batch_id: str | None = None, _: Principal = Depends(_read),
                   db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    p = await _programme(db, programme_id)
    if batch_id and (await _batch(db, batch_id)).programme_id != programme_id:
        raise ValidationError("That batch belongs to another programme")
    lines = await _lines(db, programme_id, batch_id)
    comps = (await db.execute(text("SELECT id::text AS id, code, name FROM fee_components WHERE is_active ORDER BY display_order, name"))).all()
    sems = []
    for n in range(1, p.total_semesters + 1):
        eff = _effective(lines, n)
        sems.append({"semester_no": n, "total": round(sum(_f(x.amount) for x in eff), 2),
                     "lines": [{"component_id": x.component_id, "component": x.component, "amount": _f(x.amount),
                                "source": "batch" if x.batch_id else "programme"} for x in eff]})
    return {"programme": {"id": p.id, "name": p.name, "code": p.code, "total_semesters": p.total_semesters}, "batch_id": batch_id,
            "components": [{"id": c.id, "code": c.code, "name": c.name} for c in comps], "semesters": sems}


class PlanLine(BaseModel):
    component_id: str
    amount: Decimal = Field(ge=0, le=10_000_000)


class PlanIn(BaseModel):
    programme_id: str
    batch_id: str | None = None
    semester_no: int = Field(ge=1, le=14)
    lines: list[PlanLine] = Field(max_length=40)


@router.put("/plan")
async def save_plan(body: PlanIn, principal: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Set one semester's fee, for the programme or for one batch. A component left out (or at 0) is not charged
    by this scope: for a batch, it then falls back to the programme's price."""
    p = await _programme(db, body.programme_id)
    if body.semester_no > p.total_semesters:
        raise ValidationError(f"{p.name} has {p.total_semesters} semesters")
    scope = p.name
    if body.batch_id:
        b = await _batch(db, body.batch_id)
        if b.programme_id != body.programme_id:
            raise ValidationError("That batch belongs to another programme")
        scope = b.name
    ids = [x.component_id for x in body.lines]
    if len(set(ids)) != len(ids):
        raise ValidationError("A fee head is listed twice")
    if ids:
        known = {r[0] for r in (await db.execute(text("SELECT id::text FROM fee_components WHERE id = ANY(CAST(:i AS uuid[]))"), {"i": ids})).all()}
        if len(known) != len(ids):
            raise ValidationError("Unknown fee head")
    sid = active_school_id(principal)
    await db.execute(text(
        "DELETE FROM college_fee_lines WHERE programme_id = CAST(:p AS uuid) AND semester_no = :n "
        "AND batch_id IS NOT DISTINCT FROM CAST(:b AS uuid)"), {"p": body.programme_id, "n": body.semester_no, "b": body.batch_id})
    for x in body.lines:
        if x.amount > 0:
            await db.execute(text(
                "INSERT INTO college_fee_lines (school_id, programme_id, batch_id, semester_no, component_id, amount, created_by) "
                "VALUES (:s, CAST(:p AS uuid), CAST(:b AS uuid), :n, CAST(:c AS uuid), :a, :u)"),
                {"s": sid, "p": body.programme_id, "b": body.batch_id, "n": body.semester_no, "c": x.component_id, "a": money(x.amount), "u": principal.user_id})
    total = sum((money(x.amount) for x in body.lines), Decimal(0))
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="fee.college_plan", entity_type="college_fee_lines",
                       summary=f"{scope} semester {body.semester_no} fee set to Rs {total:,.2f}")
    return await get_plan(body.programme_id, body.batch_id, principal, db)


# --------------------------------------------------------------------------- billing

async def _roster(db: AsyncSession, batch_id: str) -> list[Any]:
    return (await db.execute(text(
        "SELECT cs.student_id::text AS sid, s.first_name, s.last_name, s.admission_no, cs.university_reg_no AS reg, "
        "(SELECT e.category FROM student_enrollments e WHERE e.student_id = cs.student_id ORDER BY e.created_at DESC LIMIT 1) AS category "
        "FROM college_students cs JOIN students s ON s.id = cs.student_id WHERE cs.batch_id = CAST(:b AS uuid) AND cs.status = 'studying' "
        "ORDER BY s.first_name, s.last_name"), {"b": batch_id})).all()


async def _priced(db: AsyncSession, batch_id: str, semester_no: int) -> tuple[Any, list[Any], list[dict]]:
    b = await _batch(db, batch_id)
    if semester_no < 1 or semester_no > b.total_semesters:
        raise ValidationError(f"{b.programme} has {b.total_semesters} semesters")
    eff = _effective(await _lines(db, b.programme_id, batch_id), semester_no)
    period = _period(semester_no, b.name)
    billed = {r.sid: r for r in (await db.execute(text(
        "SELECT student_id::text AS sid, invoice_no, amount, amount_paid, status FROM invoices WHERE period_label = :p AND status <> 'cancelled'"),
        {"p": period})).all()}
    charges = [Charge(component_id=x.component_id, component_name=x.component, amount=money(x.amount), taxable=bool(x.taxable),
                      tax_rate=money(x.tax_rate or 0)) for x in eff]
    rows = []
    for s in await _roster(db, batch_id):
        bill = build_bill(charges, await approved_concessions(db, student_id=s.sid, academic_year_id=None, class_id=None, category=s.category))
        inv = billed.get(s.sid)
        rows.append({"student_id": s.sid, "name": f"{s.first_name} {s.last_name or ''}".strip(), "admission_no": s.admission_no,
                     "university_reg_no": s.reg, "gross": float(bill.subtotal), "concession": float(bill.discount_total),
                     "tax": float(bill.tax_total), "net": float(bill.net_total), "bill": bill,
                     "invoice": None if inv is None else {"invoice_no": inv.invoice_no, "amount": _f(inv.amount), "paid": _f(inv.amount_paid), "status": inv.status}})
    return b, eff, rows


@router.get("/billing")
async def billing_preview(batch_id: str, semester_no: int, _: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    b, eff, rows = await _priced(db, batch_id, semester_no)
    todo = [r for r in rows if not r["invoice"] and r["net"] > 0]
    return {"batch": b.name, "programme": b.programme, "semester_no": semester_no, "period": _period(semester_no, b.name),
            "fee": [{"component_id": x.component_id, "component": x.component, "amount": _f(x.amount), "source": "batch" if x.batch_id else "programme"} for x in eff],
            "students": [{k: v for k, v in r.items() if k != "bill"} for r in rows],
            "to_bill": len(todo), "total": round(sum(r["net"] for r in todo), 2), "already_billed": sum(1 for r in rows if r["invoice"])}


class BillIn(BaseModel):
    batch_id: str
    semester_no: int = Field(ge=1, le=14)
    due_date: date_cls | None = None


@router.post("/billing")
async def raise_semester_fees(body: BillIn, principal: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = active_school_id(principal)
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"college-fees:{sid}:{body.batch_id}:{body.semester_no}"})
    b, eff, rows = await _priced(db, body.batch_id, body.semester_no)
    if not eff:
        raise ValidationError(f"No fee is set for semester {body.semester_no} of {b.programme}. Set it in Semester Fees first.")
    period = _period(body.semester_no, b.name)
    today = date_cls.today()
    due = body.due_date
    if due is None:
        start = (await db.execute(text("SELECT start_date FROM college_semesters WHERE batch_id = CAST(:b AS uuid) AND number = :n"),
                                  {"b": body.batch_id, "n": body.semester_no})).scalar_one_or_none()
        due = max((start or today) + timedelta(days=15), today + timedelta(days=7))
    made = []
    for r in rows:
        bill = r["bill"]
        if r["invoice"] or bill.is_empty:
            continue
        inv = Invoice(
            school_id=sid, invoice_no=await numbering.allocate(db, school_id=sid, doc_type="invoice"),
            recipient_user_id=await _bill_to(db, r["student_id"], principal.user_id), student_id=r["student_id"], student_name=r["name"],
            title=f"Semester {body.semester_no} fees - {b.programme}"[:200], period_label=period, subtotal=bill.subtotal, discount=bill.discount_total,
            tax_total=bill.tax_total, amount=bill.net_total, due_date=due, issued_on=today, issued_by=principal.user_id,
            status=payment_status(net_total=bill.net_total, paid=money(0), due_date=due, on=today), notes=f"{b.name}, semester {body.semester_no}",
        )
        db.add(inv)
        await db.flush()
        for seq, line in enumerate(bill.lines, start=1):
            db.add(InvoiceItem(school_id=sid, invoice_id=inv.id, component_id=line.component_id, description=line.description,
                               quantity=line.quantity, unit_amount=line.unit_amount, discount=line.discount, tax_rate=line.tax_rate,
                               tax_amount=line.tax_amount, amount=line.amount, concessions=line.concessions, due_date=due, seq=seq))
        made.append({"student_id": r["student_id"], "invoice_no": inv.invoice_no, "amount": float(bill.net_total)})
    if not made:
        raise ValidationError("Nothing to bill: every student studying in this batch is billed for this semester already")
    await db.flush()
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="fee.college_billing", entity_type="invoice",
                       summary=f"{period}: {len(made)} invoices, Rs {sum(x['amount'] for x in made):,.2f}")
    return {"period": period, "due_date": due.isoformat(), "invoices": made, "total": round(sum(x["amount"] for x in made), 2)}


# --------------------------------------------------------------------------- dues

@router.get("/dues")
async def batch_dues(batch_id: str, _: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Each student's semester fees: billed, paid and still owed, semester by semester.

    Fee office only (FEE_MANAGE): this is every student in the batch, by name,
    with what they owe. It took FEE_READ, which every parent and student holds."""
    b = await _batch(db, batch_id)
    labels = {_period(n, b.name): n for n in range(1, b.total_semesters + 1)}
    roster = await _roster(db, batch_id)
    invs = (await db.execute(text(
        "SELECT student_id::text AS sid, period_label, invoice_no, amount, amount_paid, refunded, status, due_date FROM invoices "
        "WHERE period_label = ANY(:l) AND status <> 'cancelled' AND student_id = ANY(CAST(:s AS uuid[]))"),
        {"l": list(labels), "s": [r.sid for r in roster]})).all()
    by: dict[str, dict[int, dict]] = {}
    for i in invs:
        by.setdefault(i.sid, {})[labels[i.period_label]] = {"invoice_no": i.invoice_no, "billed": _f(i.amount), "paid": _f(i.amount_paid),
                                                            "balance": round(_f(i.amount) - _f(i.amount_paid), 2), "status": i.status,
                                                            "due_date": i.due_date.isoformat() if i.due_date else None}
    students = []
    for r in roster:
        sems = by.get(r.sid, {})
        students.append({"student_id": r.sid, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no,
                         "university_reg_no": r.reg, "semesters": {str(k): v for k, v in sorted(sems.items())},
                         "billed": round(sum(v["billed"] for v in sems.values()), 2), "paid": round(sum(v["paid"] for v in sems.values()), 2),
                         "balance": round(sum(max(v["balance"], 0) for v in sems.values()), 2)})
    return {"batch": b.name, "programme": b.programme, "current_semester": b.current_semester, "total_semesters": b.total_semesters,
            "students": students, "outstanding": round(sum(s["balance"] for s in students), 2),
            "collected": round(sum(s["paid"] for s in students), 2)}
