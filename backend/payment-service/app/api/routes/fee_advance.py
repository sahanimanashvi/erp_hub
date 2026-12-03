"""A discount for paying the rest of the year at once.

The school sets it (Fees > Fee Settings, ``advance_discount``): a percentage, the
last date it is offered, and whether it applies to whole invoices or only to
invoices for certain fee heads (by title, such as "Tuition"). At the counter, a
student's invoices that are still wholly unpaid and not yet due qualify; paying all
of them now takes the percentage off each (recorded as the invoice's discount, so
it shows on the invoice and in every report) and records the payment of what is
left, one receipt per invoice, as any counter payment.
"""

from __future__ import annotations

from datetime import date as date_cls
from decimal import ROUND_HALF_UP, Decimal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.routes.payments import _apply_payment
from app.models import Invoice
from app.repositories import InvoiceRepository

router = APIRouter(prefix="/api/payments", tags=["fee-advance"])

_manage = require(Permission.FEE_MANAGE)
TWO = Decimal("0.01")


class AdvancePayIn(BaseModel):
    invoice_ids: list[str] = Field(min_length=1, max_length=60)
    method: str = Field(default="cash", pattern=r"^(cash|card|upi|bank|online|cheque)$")
    reference: str | None = Field(default=None, max_length=120)


async def _rule(db: AsyncSession) -> dict:
    v = (await db.execute(text("SELECT value FROM school_settings WHERE key = 'advance_discount' LIMIT 1"))).scalar_one_or_none()
    return v if isinstance(v, dict) else {}


def _active(rule: dict) -> tuple[bool, str]:
    if not rule.get("enabled"):
        return False, "The school does not offer a discount for paying in advance"
    pct = Decimal(str(rule.get("percent") or 0))
    if pct <= 0 or pct >= 100:
        return False, "The advance payment discount has no percentage set"
    last = rule.get("last_date")
    if last and date_cls.today() > date_cls.fromisoformat(str(last)[:10]):
        return False, f"The advance payment discount closed on {last}"
    return True, ""


async def _eligible(db: AsyncSession, student_id: str, rule: dict, *, lock: bool = False) -> list[Invoice]:
    """The student's unpaid, not-yet-due instalments. ``lock`` (when paying)
    holds those rows: a second submit waits, then finds them paid and is
    refused, instead of discounting and receipting the same instalments twice."""
    today = date_cls.today()
    stmt = (
        select(Invoice).where(Invoice.student_id == student_id, Invoice.status.in_(("pending", "unpaid")), Invoice.amount_paid == 0)
        .order_by(Invoice.due_date)
    )
    if lock:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    rows = list((await db.execute(stmt)).scalars())
    heads = [h.strip().lower() for h in (rule.get("heads") or []) if str(h).strip()]
    out = []
    for inv in rows:
        if inv.due_date is None or inv.due_date <= today:
            continue  # already due: paying it on time earns nothing
        if heads and not any(h in (inv.title or "").lower() for h in heads):
            continue
        out.append(inv)
    return out


def _discount(amount: Decimal, pct: Decimal) -> Decimal:
    return (Decimal(amount) * pct / Decimal(100)).quantize(Decimal("1"), rounding=ROUND_HALF_UP)


@router.get("/students/{student_id}/advance-discount")
async def preview(student_id: str, _: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    rule = await _rule(db)
    ok, why = _active(rule)
    if not ok:
        return {"offered": False, "reason": why, "invoices": [], "total": 0, "discount": 0, "pay_now": 0}
    pct = Decimal(str(rule["percent"]))
    inv = await _eligible(db, student_id, rule)
    items = [{"id": str(i.id), "invoice_no": i.invoice_no, "title": i.title, "due_date": i.due_date.isoformat() if i.due_date else None,
              "amount": float(i.amount), "discount": float(_discount(i.amount, pct))} for i in inv]
    total = sum(Decimal(str(x["amount"])) for x in items)
    disc = sum(Decimal(str(x["discount"])) for x in items)
    return {"offered": bool(items), "reason": "" if items else "No unpaid instalments that are not yet due",
            "percent": float(pct), "last_date": rule.get("last_date"), "invoices": items,
            "total": float(total), "discount": float(disc), "pay_now": float(total - disc)}


@router.post("/students/{student_id}/advance-discount")
async def pay_in_advance(student_id: str, body: AdvancePayIn, principal: Principal = Depends(_manage),
                         db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    rule = await _rule(db)
    ok, why = _active(rule)
    if not ok:
        raise ValidationError(why)
    pct = Decimal(str(rule["percent"]))
    eligible = {str(i.id): i for i in await _eligible(db, student_id, rule, lock=True)}
    chosen = list(dict.fromkeys(body.invoice_ids))
    missing = [i for i in chosen if i not in eligible]
    if missing:
        raise ValidationError("Some of these invoices do not qualify (paid, already due, or another student's)")
    if rule.get("require_all", True) and set(chosen) != set(eligible):
        raise ValidationError("The discount is for paying all the remaining instalments together")
    sid = active_school_id(principal)
    receipts, total_disc, total_paid = [], Decimal(0), Decimal(0)
    for iid in chosen:
        inv = eligible[iid]
        d = _discount(inv.amount, pct)
        await InvoiceRepository(db).update(inv, discount=Decimal(inv.discount or 0) + d, amount=Decimal(inv.amount) - d)
        pay = await _apply_payment(db, invoice=inv, amount=Decimal(inv.amount), method=body.method,
                                   reference=(body.reference or None), school_id=sid, paid_by=principal.user_id)
        receipts.append({"invoice_id": iid, "receipt_no": pay.receipt_no, "paid": float(pay.amount), "discount": float(d)})
        total_disc += d
        total_paid += Decimal(pay.amount)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="fee.advance_discount", entity_type="student",
                       entity_id=student_id, summary=f"Paid {len(receipts)} instalments in advance: Rs {total_paid} after {pct}% off (Rs {total_disc})")
    return {"receipts": receipts, "discount": float(total_disc), "paid": float(total_paid)}
