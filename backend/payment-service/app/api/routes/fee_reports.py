"""The fee office's books: what was collected, day by day and by how it was paid.

Fee day book: every receipt of a day (or a run of days), every refund paid out, the
admission payments taken at the desk, and imprest deposits and refunds, each day totalled by mode (cash, UPI,
card, bank, cheque, online), with the cash to account for at the close (cash taken
less cash refunded). Reverted receipts are left out; cancelled admission payments
too.
"""

from __future__ import annotations

from datetime import date as date_cls
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from skolar_common.exceptions import ForbiddenError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import current_principal, get_tenant_db, require
from app.api.scope import may_see_invoice
from app.repositories import InvoiceRepository

router = APIRouter(prefix="/api/payments", tags=["fee-reports"])

_books = require(Permission.FEE_MANAGE)
METHODS = ("cash", "upi", "card", "bank", "cheque", "online")


def _f(v) -> float:
    return round(float(v or 0), 2)


def transaction_label(reference: str | None) -> str | None:
    """What a family is shown for a payment's gateway reference.

    The simulated provider's ids ("sim_sim_order_41f2...") were printed as if
    they were a bank's transaction id, and capitalised to "Sim_sim_order"
    (Parent BUG-053). A real gateway id is shown as it is."""
    ref = (reference or "").strip()
    if not ref:
        return None
    if ref.startswith("sim_"):
        return "Demo payment (no money moved)"
    return ref


def days_late(due, paid) -> int:
    """Days a payment came after its bill's due date; 0 when on time or undated."""
    if not due or not paid:
        return 0
    return max(0, (paid - due).days)


@router.get("/day-book")
async def fee_day_book(
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    _: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    d1 = date_from or date_cls.today()
    d2 = date_to or d1
    if d2 < d1:
        raise ValidationError("The end date is before the start date")
    if (d2 - d1).days > 92:
        raise ValidationError("Choose at most three months at a time")
    p = {"a": d1, "b": d2}
    receipts = (await db.execute(text(
        "SELECT p.id::text, COALESCE(p.paid_on, p.created_at::date) AS d, p.receipt_no, p.amount, p.method, p.reference, "
        "i.student_name, i.title, i.invoice_no FROM payments p JOIN invoices i ON i.id = p.invoice_id "
        "WHERE p.status = 'success' AND COALESCE(p.paid_on, p.created_at::date) BETWEEN :a AND :b ORDER BY 2, p.created_at"
    ), p)).all()
    refunds = (await db.execute(text(
        "SELECT f.id::text, COALESCE(f.paid_on, f.approved_on, f.created_at::date) AS d, f.refund_no, f.amount, f.method, f.reference, "
        "f.reason, i.student_name FROM fee_refunds f JOIN invoices i ON i.id = f.invoice_id "
        "WHERE f.status = 'paid' AND COALESCE(f.paid_on, f.approved_on, f.created_at::date) BETWEEN :a AND :b ORDER BY 2"
    ), p)).all()
    # Money taken during admission, before the child is a student (erp-service's table; one database).
    try:
        async with db.begin_nested():
            admissions = (await db.execute(text(
                "SELECT id::text, paid_on AS d, receipt_no, amount, method, reference, applicant_name, kind "
                "FROM admission_payments WHERE status = 'paid' AND paid_on BETWEEN :a AND :b ORDER BY paid_on, created_at"
            ), p)).all()
    except Exception:  # noqa: BLE001 - a database without the admissions table yet
        admissions = []
    imprest = (await db.execute(text(
        "SELECT id::text, kind, entry_date AS d, receipt_no, amount, method, reference, student_name, description "
        "FROM imprest_entries WHERE status = 'posted' AND kind IN ('deposit','refund') AND entry_date BETWEEN :a AND :b "
        "ORDER BY entry_date, created_at"
    ), p)).all()
    days: dict[str, dict] = {}

    def day(d) -> dict:
        k = d.isoformat()
        return days.setdefault(k, {"date": k, "receipts": [], "refunds": [], "by_method": {m: 0.0 for m in METHODS},
                                   "collected": 0.0, "refunded": 0.0})

    for r in receipts:
        x = day(r.d)
        x["receipts"].append({"id": r.id, "receipt_no": r.receipt_no, "student": r.student_name, "for": r.title,
                              "invoice_no": r.invoice_no, "method": r.method, "reference": r.reference, "amount": _f(r.amount), "source": "fee"})
        x["by_method"][r.method] = round(x["by_method"].get(r.method, 0) + _f(r.amount), 2)
        x["collected"] = round(x["collected"] + _f(r.amount), 2)
    kinds = {"form": "Application form fee", "registration": "Registration fee", "seat": "Seat confirmation", "other": "Admission payment"}
    for r in admissions:
        x = day(r.d)
        x["receipts"].append({"id": r.id, "receipt_no": r.receipt_no, "student": r.applicant_name, "for": kinds.get(r.kind, "Admission payment"),
                              "invoice_no": None, "method": r.method, "reference": r.reference, "amount": _f(r.amount), "source": "admission"})
        x["by_method"][r.method] = round(x["by_method"].get(r.method, 0) + _f(r.amount), 2)
        x["collected"] = round(x["collected"] + _f(r.amount), 2)
    for r in imprest:
        x = day(r.d)
        if r.kind == "deposit":
            x["receipts"].append({"id": r.id, "receipt_no": r.receipt_no, "student": r.student_name, "for": "Imprest deposit",
                                  "invoice_no": None, "method": r.method, "reference": r.reference, "amount": _f(r.amount), "source": "imprest"})
            x["by_method"][r.method] = round(x["by_method"].get(r.method, 0) + _f(r.amount), 2)
            x["collected"] = round(x["collected"] + _f(r.amount), 2)
        else:
            x["refunds"].append({"id": r.id, "refund_no": None, "student": r.student_name, "reason": "Imprest refund",
                                 "method": r.method, "reference": r.reference, "amount": _f(r.amount)})
            x["refunded"] = round(x["refunded"] + _f(r.amount), 2)
    for r in refunds:
        x = day(r.d)
        x["refunds"].append({"id": r.id, "refund_no": r.refund_no, "student": r.student_name, "reason": r.reason,
                             "method": r.method, "reference": r.reference, "amount": _f(r.amount)})
        x["refunded"] = round(x["refunded"] + _f(r.amount), 2)
    out = []
    for k in sorted(days):
        x = days[k]
        cash_out = sum(f["amount"] for f in x["refunds"] if (f["method"] or "") == "cash")
        x["cash_in_hand"] = round(x["by_method"].get("cash", 0) - cash_out, 2)
        x["net"] = round(x["collected"] - x["refunded"], 2)
        out.append(x)
    total_by = {m: round(sum(x["by_method"].get(m, 0) for x in out), 2) for m in METHODS}
    return {
        "from": d1.isoformat(), "to": d2.isoformat(), "days": out, "by_method": total_by,
        "collected": round(sum(x["collected"] for x in out), 2), "refunded": round(sum(x["refunded"] for x in out), 2),
        "net": round(sum(x["net"] for x in out), 2), "cash_in_hand": round(sum(x["cash_in_hand"] for x in out), 2),
        "receipt_count": sum(len(x["receipts"]) for x in out),
    }


@router.get("/gst-report")
async def gst_report(
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    _: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """GST on fee invoices issued in a period: each taxed line (taxable value, rate,
    CGST and SGST, intra-state, so half the tax each), and the summaries a GSTR-1
    needs: by rate, and by HSN / SAC. Cancelled invoices are left out."""
    t = date_to or date_cls.today()
    f = date_from or t.replace(day=1)
    if t < f:
        raise ValidationError("The end date is before the start date")
    rows = (await db.execute(text(
        "SELECT i.invoice_no, COALESCE(i.issued_on, i.created_at::date) AS d, i.student_name, it.description, it.tax_rate, "
        "it.tax_amount, it.amount, c.hsn_sac, c.name AS component FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id "
        "LEFT JOIN fee_components c ON c.id = it.component_id WHERE i.status <> 'cancelled' AND it.tax_amount > 0 "
        "AND COALESCE(i.issued_on, i.created_at::date) BETWEEN :f AND :t ORDER BY 2, i.invoice_no"
    ), {"f": f, "t": t})).all()
    lines, by_rate, by_hsn = [], {}, {}
    for r in rows:
        tax = Decimal(str(r.tax_amount))
        value = Decimal(str(r.amount)) - tax
        cgst = (tax / 2).quantize(Decimal("0.01"))
        sgst = tax - cgst
        x = {"invoice_no": r.invoice_no, "date": r.d.isoformat(), "student": r.student_name, "item": r.description or r.component,
             "hsn_sac": r.hsn_sac, "rate": _f(r.tax_rate), "taxable_value": _f(value), "cgst": _f(cgst), "sgst": _f(sgst), "total": _f(r.amount)}
        lines.append(x)
        for key, bucket in ((f"{_f(r.tax_rate)}", by_rate), (r.hsn_sac or "not set", by_hsn)):
            b = bucket.setdefault(key, {"key": key, "rate": _f(r.tax_rate), "taxable_value": 0.0, "cgst": 0.0, "sgst": 0.0, "total": 0.0, "lines": 0})
            for k in ("taxable_value", "cgst", "sgst", "total"):
                b[k] = round(b[k] + x[k], 2)
            b["lines"] += 1
    total = {k: round(sum(x[k] for x in lines), 2) for k in ("taxable_value", "cgst", "sgst", "total")}
    return {"from": f.isoformat(), "to": t.isoformat(), "lines": lines, "by_rate": list(by_rate.values()),
            "by_hsn": list(by_hsn.values()), "total": total, "missing_hsn": sum(1 for x in lines if not x["hsn_sac"])}


@router.get("/invoices/{invoice_id}/document")
async def invoice_document(
    invoice_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """An invoice as a document: its lines (with HSN / SAC and tax), what has been paid
    against it, and the school's GST registration. With GST on and any taxed line, it
    is a tax invoice, and each line's tax is split CGST / SGST (supply within the state)."""
    inv = await InvoiceRepository(db).get(invoice_id)
    if inv is None:
        raise NotFoundError("Invoice not found")
    if not await may_see_invoice(inv, principal, db):
        raise ForbiddenError("Not your invoice")
    items = (await db.execute(text(
        "SELECT it.description, it.quantity, it.unit_amount, it.discount, it.tax_rate, it.tax_amount, it.amount, it.due_date, c.hsn_sac "
        "FROM invoice_items it LEFT JOIN fee_components c ON c.id = it.component_id WHERE it.invoice_id = CAST(:i AS uuid) ORDER BY it.seq"
    ), {"i": invoice_id})).all()
    pays = (await db.execute(text(
        "SELECT id::text AS id, receipt_no, amount, method, reference, COALESCE(paid_on, created_at::date) AS d FROM payments "
        "WHERE invoice_id = CAST(:i AS uuid) AND status = 'success' ORDER BY 6"), {"i": invoice_id})).all()
    gst = (await db.execute(text("SELECT value FROM school_settings WHERE key = 'gst_settings' LIMIT 1"))).scalar_one_or_none() or {}
    school = (await db.execute(text("SELECT name, address, city FROM schools WHERE id = CAST(:s AS uuid)"),
                               {"s": str(inv.school_id)})).first()
    lines = []
    for r in items:
        tax = Decimal(str(r.tax_amount or 0))
        cg = (tax / 2).quantize(Decimal("0.01"))
        lines.append({"description": r.description, "hsn_sac": r.hsn_sac, "quantity": _f(r.quantity), "rate": _f(r.unit_amount),
                      "discount": _f(r.discount), "taxable_value": _f(Decimal(str(r.amount)) - tax), "tax_rate": _f(r.tax_rate),
                      "cgst": _f(cg), "sgst": _f(tax - cg), "amount": _f(r.amount), "due_date": r.due_date.isoformat() if r.due_date else None})
    if not lines:
        lines.append({"description": inv.title, "hsn_sac": None, "quantity": 1.0, "rate": _f(inv.subtotal or inv.amount), "discount": _f(inv.discount),
                      "taxable_value": _f(inv.amount), "tax_rate": 0.0, "cgst": 0.0, "sgst": 0.0, "amount": _f(inv.amount), "due_date": None})
    taxed = any(x["tax_rate"] > 0 for x in lines)
    gst_on = bool(isinstance(gst, dict) and gst.get("enabled") and gst.get("gstin"))
    return {
        "id": str(inv.id), "invoice_no": inv.invoice_no, "title": inv.title, "student_name": inv.student_name,
        # A bill raised without an issue date was still raised on the day it was made.
        "issued_on": (inv.issued_on or (inv.created_at.date() if inv.created_at else None)).isoformat() if (inv.issued_on or inv.created_at) else None,
        "due_date": inv.due_date.isoformat() if inv.due_date else None,
        "status": inv.status, "period_label": inv.period_label, "notes": inv.notes, "terms": inv.terms,
        "subtotal": _f(inv.subtotal), "discount": _f(inv.discount), "fine": _f(inv.fine), "tax_total": _f(inv.tax_total),
        "amount": _f(inv.amount), "amount_paid": _f(inv.amount_paid), "balance": _f(Decimal(inv.amount) - Decimal(inv.amount_paid)),
        "lines": lines, "payments": [{"id": p.id, "receipt_no": p.receipt_no, "amount": _f(p.amount), "method": p.method,
                                      "reference": transaction_label(p.reference), "date": p.d.isoformat(),
                                      "days_late": days_late(inv.due_date, p.d)} for p in pays],
        "tax_invoice": gst_on and taxed,
        "school": {"name": school.name if school else "", "address": ", ".join(x for x in ((school.address if school else None), (school.city if school else None)) if x),
                   "gstin": gst.get("gstin") if gst_on else None, "legal_name": gst.get("legal_name") if gst_on else None,
                   "state": gst.get("state") if gst_on else None, "state_code": gst.get("state_code") if gst_on else None},
    }


@router.get("/receipts/{payment_id}/document")
async def receipt_document(
    payment_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """One payment as its own receipt: proof that this amount was paid, on this
    day, by this means, against this bill, and what is left. The receipt number
    used to open the invoice, so a family had no separate proof of payment, and
    "print invoice" and "print receipt" gave the same page (Parent BUG-051, 056)."""
    pay = (await db.execute(text(
        "SELECT id::text AS id, invoice_id::text AS invoice_id, receipt_no, amount, method, reference, status, "
        "COALESCE(paid_on, created_at::date) AS d, collected_by_name FROM payments WHERE id = CAST(:p AS uuid)"
    ), {"p": payment_id})).first()
    if pay is None:
        raise NotFoundError("Receipt not found")
    inv = await InvoiceRepository(db).get(pay.invoice_id)
    if inv is None or not await may_see_invoice(inv, principal, db):
        raise ForbiddenError("Not your receipt")
    paid_to_date = (await db.execute(text(
        "SELECT COALESCE(SUM(amount), 0) FROM payments WHERE invoice_id = CAST(:i AS uuid) AND status = 'success' "
        "AND (COALESCE(paid_on, created_at::date), created_at) <= (SELECT COALESCE(paid_on, created_at::date), created_at FROM payments WHERE id = CAST(:p AS uuid))"
    ), {"i": pay.invoice_id, "p": payment_id})).scalar() or 0
    school = (await db.execute(text("SELECT name, address, city FROM schools WHERE id = CAST(:s AS uuid)"),
                               {"s": str(inv.school_id)})).first()
    return {
        "id": pay.id, "receipt_no": pay.receipt_no, "date": pay.d.isoformat(), "amount": _f(pay.amount),
        "method": pay.method, "transaction": transaction_label(pay.reference), "status": pay.status,
        "collected_by": pay.collected_by_name,
        "invoice": {"id": str(inv.id), "invoice_no": inv.invoice_no, "title": inv.title, "student_name": inv.student_name,
                    "due_date": inv.due_date.isoformat() if inv.due_date else None, "amount": _f(inv.amount),
                    "fine": _f(inv.fine)},
        "paid_to_date": _f(paid_to_date), "balance_after": _f(Decimal(inv.amount) - Decimal(str(paid_to_date))),
        "days_late": days_late(inv.due_date, pay.d),
        "school": {"name": school.name if school else "",
                   "address": ", ".join(x for x in ((school.address if school else None), (school.city if school else None)) if x)},
    }
