"""Hostel fees, billed through the fee system like any other fee.

For a month, every hostel allocation that overlaps it is billed its monthly fee, for
the share of the month the student was in the hostel (a student who moved in on the
16th pays for 16 days of 31) unless the school bills whole months. Each bill is an
ordinary invoice ("Hostel Fee - October 2026"), with its period recorded, so it shows
on the student's fees, is collected at the counter, and is never raised twice for the
same student and month.

A stay whose session is over and the next begun is ended first (Principal BUG-132,
skolar_common.hostel_stays), so a month after the session is not billed to it.
"""

from __future__ import annotations

from calendar import monthrange
from datetime import date as date_cls
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from skolar_common import numbering
from skolar_common.audit import record_audit
from skolar_common.exceptions import ValidationError
from skolar_common.hostel_stays import end_stays_of_closed_sessions
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.routes.fees import _bill_to
from app.fee_engine import payment_status
from app.models import InvoiceItem
from app.repositories import InvoiceRepository

router = APIRouter(prefix="/api/payments/hostel-billing", tags=["fee-hostel"])

_manage = require(Permission.FEE_MANAGE)
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


RUPEE = Decimal("1")
_LINE_TEXT = {"room": "Room charge", "mess": "Mess charge", "other": "Hostel fee"}


def bill_lines(room: Decimal, mess: Decimal, other: Decimal, total: Decimal) -> list[tuple[str, Decimal]]:
    """A month's hostel bill in its parts (sheet round 11, BUG-133): the room charge, the
    mess charge, and the fee of any stay given before the two were kept apart ("other").
    Each part is rounded to the rupee and the last takes the difference, so the lines
    always add up to the bill."""
    parts = [(k, Decimal(v)) for k, v in (("room", room), ("mess", mess), ("other", other)) if Decimal(v) > 0]
    if not parts or total <= 0:
        return []
    out = [(k, v.quantize(RUPEE, rounding=ROUND_HALF_UP)) for k, v in parts[:-1]]
    out.append((parts[-1][0], total - sum((v for _, v in out), Decimal(0))))
    return out


class BillIn(BaseModel):
    month: str = Field(pattern=r"^\d{4}-\d{2}$")
    prorate: bool = True
    due_date: date_cls | None = None


async def _rows(db: AsyncSession, month: str, prorate: bool) -> list[dict]:
    y, m = int(month[:4]), int(month[5:7])
    days = monthrange(y, m)[1]
    first, last = date_cls(y, m, 1), date_cls(y, m, days)
    allocs = (await db.execute(text(
        "SELECT a.student_id::text AS sid, a.from_date, a.to_date, a.monthly_fee, a.room_fee, a.mess_fee, a.meal_plan, r.block, r.room_no, a.bed_no, "
        "s.first_name, s.last_name, s.admission_no FROM hostel_allocations a JOIN hostel_rooms r ON r.id = a.room_id "
        "JOIN students s ON s.id = a.student_id WHERE a.from_date <= :l AND (a.to_date IS NULL OR a.to_date >= :f) ORDER BY s.first_name"
    ), {"f": first, "l": last})).all()
    # The month's invoice per student, with what has been paid on it (BUG-134 steps 11-12).
    bills = {r.sid: r for r in (await db.execute(text(
        "SELECT student_id::text AS sid, id::text AS id, invoice_no, amount, amount_paid, refunded, due_date FROM invoices "
        "WHERE period_label = :p AND status <> 'cancelled'"
    ), {"p": f"Hostel {month}"})).all()}
    billed = {k: b.invoice_no for k, b in bills.items()}
    per: dict[str, dict] = {}
    for a in allocs:
        start = max(a.from_date, first)
        # An allocation ended by a room move on day X and the next starting on X share that day: count the end day out.
        end = min(a.to_date - timedelta(days=1), last) if a.to_date else last
        n = max(0, (end - start).days + 1)
        fee = Decimal(str(a.monthly_fee or 0))
        share = (Decimal(n) / days) if prorate else (Decimal(1) if n else Decimal(0))
        amount = fee * share
        x = per.setdefault(a.sid, {"student_id": a.sid, "name": f"{a.first_name} {a.last_name or ''}".strip(), "admission_no": a.admission_no,
                                   "room": f"{a.block} {a.room_no} / bed {a.bed_no}", "meal_plan": a.meal_plan, "monthly_fee": float(fee),
                                   "days": 0, "amount": Decimal(0), "invoice_no": billed.get(a.sid),
                                   "_room": Decimal(0), "_mess": Decimal(0), "_other": Decimal(0)})
        x["days"] += n
        x["amount"] += amount
        x["room"] = f"{a.block} {a.room_no} / bed {a.bed_no}"
        # Room charge + mess charge (BUG-133); a stay given before they were kept apart bills as one fee.
        if a.room_fee is None and a.mess_fee is None:
            x["_other"] += amount
        else:
            x["_room"] += Decimal(str(a.room_fee or 0)) * share
            x["_mess"] += Decimal(str(a.mess_fee or 0)) * share
        x["room_fee"] = None if a.room_fee is None else float(a.room_fee)
        x["mess_fee"] = None if a.mess_fee is None else float(a.mess_fee)
        x["monthly_fee"] = float(fee)
        x["meal_plan"] = a.meal_plan
    out = []
    for x in per.values():
        x["days"] = min(x["days"], days)
        total = Decimal(x["amount"]).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        x["amount"] = float(total)
        x["days_in_month"] = days
        x["lines"] = [{"kind": k, "label": _LINE_TEXT[k], "amount": float(v)}
                      for k, v in bill_lines(x.pop("_room"), x.pop("_mess"), x.pop("_other"), total)]
        b = bills.get(x["student_id"])
        x["invoice_id"] = b.id if b else None
        if b:
            paid = Decimal(str(b.amount_paid or 0))
            x["invoice_amount"] = float(b.amount)
            x["paid"] = float(paid)
            x["balance"] = float(max(Decimal(0), Decimal(str(b.amount)) - paid))
            x["invoice_status"] = payment_status(net_total=Decimal(str(b.amount)), paid=paid, refunded=Decimal(str(b.refunded or 0)),
                                                 due_date=b.due_date, on=date_cls.today())
        else:
            x["invoice_amount"] = x["paid"] = x["balance"] = None
            x["invoice_status"] = None
        out.append(x)
    return out


@router.get("")
async def preview(
    month: str = Query(..., pattern=r"^\d{4}-\d{2}$"),
    prorate: bool = True,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    await end_stays_of_closed_sessions(db, principal.school_id)
    rows = await _rows(db, month, prorate)
    todo = [r for r in rows if not r["invoice_no"] and r["amount"] > 0]
    return {"month": month, "rows": rows, "to_bill": len(todo), "total": round(sum(r["amount"] for r in todo), 2),
            "already_billed": sum(1 for r in rows if r["invoice_no"])}


@router.post("")
async def raise_bills(body: BillIn, principal: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = active_school_id(principal)
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"hostel-billing:{sid}:{body.month}"})
    await end_stays_of_closed_sessions(db, sid)
    y, m = int(body.month[:4]), int(body.month[5:7])
    due = body.due_date or max(date_cls(y, m, 10), date_cls.today() + timedelta(days=7))
    label = f"{MONTHS[m - 1]} {y}"
    made = []
    for r in await _rows(db, body.month, body.prorate):
        if r["invoice_no"] or r["amount"] <= 0:
            continue
        amt = Decimal(str(r["amount"]))
        inv = await InvoiceRepository(db).create(
            school_id=sid, recipient_user_id=await _bill_to(db, r["student_id"], principal.user_id), student_id=r["student_id"],
            student_name=r["name"], title=f"Hostel Fee - {label}", amount=amt, subtotal=amt, due_date=due, issued_on=date_cls.today(),
            period_label=f"Hostel {body.month}", invoice_no=await numbering.allocate(db, school_id=sid, doc_type="invoice"),
            issued_by=principal.user_id,
            notes=f"{r['room']}; {r['days']} of {r['days_in_month']} days" + (f"; {r['meal_plan']}" if r["meal_plan"] else ""),
        )
        # The bill's lines: room charge + mess charge (BUG-133), so the invoice and receipt say what it is for.
        for seq, line in enumerate(r["lines"], start=1):
            what = {"room": f"Room charge - {r['room']}", "mess": f"Mess charge - {r['meal_plan'] or 'mess'}",
                    "other": f"Hostel fee - {r['room']}"}[line["kind"]]
            amt_line = Decimal(str(line["amount"]))
            db.add(InvoiceItem(school_id=sid, invoice_id=inv.id, description=f"{what} ({r['days']} of {r['days_in_month']} days)"[:240],
                               quantity=Decimal(1), unit_amount=amt_line, amount=amt_line, due_date=due, seq=seq))
        made.append({"student_id": r["student_id"], "invoice_no": inv.invoice_no, "amount": float(amt)})
    if not made:
        raise ValidationError("Nothing to bill: everyone in the hostel this month is billed already, or has no fee set")
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="fee.hostel_billing", entity_type="invoice",
                       summary=f"Hostel fees for {label}: {len(made)} invoices, Rs {sum(x['amount'] for x in made):,.0f}")
    return {"month": body.month, "invoices": made, "total": round(sum(x["amount"] for x in made), 2)}


# --------------------------------------------------------------------------- dues
# Fee due and payment tracking (sheet round 11, BUG-134 step 12): every hostel bill,
# what has been paid on it and what is still owed, overdue first.

@router.get("/dues")
async def dues(
    view: str = Query(default="due", pattern=r"^(due|overdue|paid|all)$"),
    student_id: str | None = Query(default=None, max_length=40),
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    where, p = ["period_label LIKE 'Hostel %'", "status <> 'cancelled'"], {}
    if student_id:
        where.append("student_id = CAST(:s AS uuid)")
        p["s"] = student_id
    rows = (await db.execute(text(
        "SELECT id::text AS id, student_id::text AS student_id, student_name, invoice_no, title, period_label, amount, amount_paid, "
        f"refunded, due_date, issued_on FROM invoices WHERE {' AND '.join(where)} ORDER BY due_date NULLS LAST, student_name LIMIT 2000"
    ), p)).all()
    today = date_cls.today()
    items = []
    for r in rows:
        amount, paid = Decimal(str(r.amount)), Decimal(str(r.amount_paid or 0))
        st = payment_status(net_total=amount, paid=paid, refunded=Decimal(str(r.refunded or 0)), due_date=r.due_date, on=today)
        items.append({"invoice_id": r.id, "student_id": r.student_id, "name": r.student_name, "invoice_no": r.invoice_no, "title": r.title,
                      "month": (r.period_label or "")[len("Hostel "):], "amount": float(amount), "paid": float(paid),
                      "balance": float(max(Decimal(0), amount - paid)), "due_date": r.due_date.isoformat() if r.due_date else None,
                      "status": st, "overdue": st == "overdue"})
    totals = {"billed": round(sum(i["amount"] for i in items), 2), "collected": round(sum(i["paid"] for i in items), 2),
              "due": round(sum(i["balance"] for i in items), 2),
              "overdue": round(sum(i["balance"] for i in items if i["overdue"]), 2),
              "students_owing": len({i["student_id"] for i in items if i["balance"] > 0})}
    pick = {"due": lambda i: i["balance"] > 0, "overdue": lambda i: i["overdue"], "paid": lambda i: i["balance"] <= 0,
            "all": lambda i: True}[view]
    return {"items": [i for i in items if pick(i)], "totals": totals}
