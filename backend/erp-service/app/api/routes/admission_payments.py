"""Money taken during admission, before the child is a student, and the seat it holds.

A family pays against their enquiry: the application form fee (which sells the form
and gives it a number), the registration fee, and the seat confirmation amount (which
confirms the seat for the class applied for), or anything else the school charges.
Each payment gets a receipt number from the school's "Admission receipt" series and
is posted to the ledger (Dr cash or bank, Cr Admission & Registration Fees). A wrong
one is cancelled with a reason; it stays on record.

What the payments mean for the enquiry is written onto it: the form (number, sold,
returned), the seat (reserved or confirmed), and ``fee_status`` (registration paid).
Seats are counted against the class's section capacity, less the students already in
it, so the office can see what is left before confirming one.

Reading them, and holding a seat or marking a form returned, is open to the
admissions office (STUDENT_WRITE) and the finance office (FEE_MANAGE); parents hold
neither. Taking or cancelling money needs FEE_MANAGE (see ``_cashier``).
"""

from __future__ import annotations

import json
from datetime import date as date_cls
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common import numbering
from skolar_common.audit import record_audit
from skolar_common.exceptions import ForbiddenError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.numbering import active_session_code

router = APIRouter(prefix="/api/erp/admission-payments", tags=["admission-payments"])

KINDS = ("form", "registration", "seat", "other")
KIND_LABEL = {"form": "Application form fee", "registration": "Registration fee", "seat": "Seat confirmation", "other": "Admission payment"}
METHODS = ("cash", "upi", "card", "bank", "cheque", "online")


async def _office(principal: Principal = Depends(current_principal)) -> Principal:
    if not (principal.has(Permission.STUDENT_WRITE) or principal.has(Permission.FEE_MANAGE)):
        raise ForbiddenError("Insufficient permissions")
    return principal


# Taking money and cancelling a receipt are the fee office's. STUDENT_WRITE is
# also what the Health, Discipline and Operations modules grant
# (skolar_common/module_access.py), so with _office a school nurse could take
# admission cash and cancel the receipts. The Admission module grants
# FEE_MANAGE, so the admissions desk keeps both.
_cashier = require(Permission.FEE_MANAGE)


class PaymentIn(BaseModel):
    application_id: str
    kind: str = Field(pattern=r"^(form|registration|seat|other)$")
    amount: Decimal = Field(gt=0, le=Decimal("10000000"))
    method: str = Field(default="cash", pattern=r"^(cash|upi|card|bank|cheque|online)$")
    reference: str | None = Field(default=None, max_length=120)
    paid_on: date_cls | None = None
    payer_name: str | None = Field(default=None, max_length=200)
    notes: str | None = Field(default=None, max_length=1000)


class CancelIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class SeatIn(BaseModel):
    # reserved: held without payment; released: let go; none: clear it
    status: str = Field(pattern=r"^(reserved|released|none)$")


class FormIn(BaseModel):
    returned_on: date_cls | None = None


_COLS = (
    "id::text, application_id::text AS application_id, receipt_no, kind, amount, method, reference, paid_on, "
    "payer_name, applicant_name, class_applied, notes, status, cancelled_reason, cancelled_at, created_at"
)


def _out(r: Any) -> dict:
    return {
        "id": r.id, "application_id": r.application_id, "receipt_no": r.receipt_no, "kind": r.kind,
        "kind_label": KIND_LABEL.get(r.kind, r.kind), "amount": float(r.amount), "method": r.method,
        "reference": r.reference, "paid_on": r.paid_on.isoformat() if r.paid_on else None,
        "payer_name": r.payer_name, "applicant_name": r.applicant_name, "class_applied": r.class_applied,
        "notes": r.notes, "status": r.status, "cancelled_reason": r.cancelled_reason,
        "cancelled_at": r.cancelled_at.isoformat() if r.cancelled_at else None,
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }


async def _application(db: AsyncSession, app_id: str, *, lock: bool = False) -> Any:
    """The enquiry. ``lock``: hold its row until the transaction ends, so two
    desks taking the same fee for it are decided one after the other."""
    row = (await db.execute(text(
        "SELECT id::text, application_no, applicant_name, parent_name, class_applied, stage, fee_status, extra "
        "FROM admission_applications WHERE id = CAST(:id AS uuid)" + (" FOR UPDATE" if lock else "")
    ), {"id": app_id})).first()
    if row is None:
        raise NotFoundError("Enquiry not found")
    return row


async def _set_extra(db: AsyncSession, app_id: str, key: str, value: dict | None) -> None:
    if value is None:
        await db.execute(text(
            "UPDATE admission_applications SET extra = COALESCE(extra, '{}'::jsonb) - CAST(:k AS text), updated_at = now() "
            "WHERE id = CAST(:id AS uuid)"
        ), {"k": key, "id": app_id})
    else:
        await db.execute(text(
            "UPDATE admission_applications SET extra = jsonb_set(COALESCE(extra, '{}'::jsonb), CAST(:path AS text[]), CAST(:v AS jsonb), true), "
            "updated_at = now() WHERE id = CAST(:id AS uuid)"
        ), {"path": [key], "v": _json(value), "id": app_id})


def _json(v: Any) -> str:
    return json.dumps(v, default=str)


async def _refresh_state(db: AsyncSession, school_id: str, app: Any) -> None:
    """Write onto the enquiry what its paid payments mean: the form sold, the seat
    confirmed, the registration paid. A cancelled payment takes its meaning back."""
    paid = (await db.execute(text(
        "SELECT kind, MIN(paid_on) AS first_on, MAX(paid_on) AS last_on FROM admission_payments "
        "WHERE application_id = CAST(:a AS uuid) AND status = 'paid' GROUP BY kind"
    ), {"a": app.id})).all()
    by = {r.kind: r for r in paid}
    extra = app.extra or {}
    form = dict(extra.get("form") or {})
    if "form" in by:
        if not form.get("number"):
            form["number"] = await numbering.allocate(
                db, school_id=school_id, doc_type="application_form", session_code=await active_session_code(db))
        form["sold_on"] = by["form"].first_on.isoformat()
        await _set_extra(db, app.id, "form", form)
    elif form.get("sold_on"):
        # The form fee was cancelled: the form is no longer sold, but keeps its number.
        form.pop("sold_on", None)
        await _set_extra(db, app.id, "form", form)
    seat = dict(extra.get("seat") or {})
    if "seat" in by:
        seat.update({"status": "confirmed", "confirmed_on": by["seat"].first_on.isoformat()})
        await _set_extra(db, app.id, "seat", seat)
    elif seat.get("status") == "confirmed":
        seat.update({"status": "reserved", "confirmed_on": None})
        await _set_extra(db, app.id, "seat", seat)
    # fee_status: registration_paid once registration is paid; admission_paid is set
    # by the admission itself and is left alone here.
    if app.fee_status != "admission_paid":
        fs = "registration_paid" if "registration" in by else "not_started"
        if fs != app.fee_status:
            await db.execute(text(
                "UPDATE admission_applications SET fee_status = :f, updated_at = now() WHERE id = CAST(:id AS uuid)"
            ), {"f": fs, "id": app.id})


@router.get("")
async def list_payments(
    application_id: str | None = None,
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    kind: str | None = Query(default=None, pattern=r"^(form|registration|seat|other)$"),
    include_cancelled: bool = True,
    _: Principal = Depends(_office),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    where, p = ["TRUE"], {}
    if application_id:
        where.append("application_id = CAST(:a AS uuid)")
        p["a"] = application_id
    if date_from:
        where.append("paid_on >= :f")
        p["f"] = date_from
    if date_to:
        where.append("paid_on <= :t")
        p["t"] = date_to
    if kind:
        where.append("kind = :k")
        p["k"] = kind
    if not include_cancelled:
        where.append("status = 'paid'")
    rows = (await db.execute(text(
        f"SELECT {_COLS} FROM admission_payments WHERE {' AND '.join(where)} ORDER BY paid_on DESC, created_at DESC"
    ), p)).all()
    items = [_out(r) for r in rows]
    paid = [x for x in items if x["status"] == "paid"]
    return {
        "items": items,
        "total": round(sum(x["amount"] for x in paid), 2),
        "by_kind": {k: round(sum(x["amount"] for x in paid if x["kind"] == k), 2) for k in KINDS},
        "by_method": {m: round(sum(x["amount"] for x in paid if x["method"] == m), 2) for m in METHODS},
    }


@router.get("/{payment_id}")
async def get_payment(
    payment_id: str,
    _: Principal = Depends(_office),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    r = (await db.execute(text(f"SELECT {_COLS} FROM admission_payments WHERE id = CAST(:id AS uuid)"), {"id": payment_id})).first()
    if r is None:
        raise NotFoundError("Payment not found")
    out = _out(r)
    if r.application_id:
        a = (await db.execute(text(
            "SELECT application_no, parent_name, phone, extra FROM admission_applications WHERE id = CAST(:id AS uuid)"
        ), {"id": r.application_id})).first()
        if a:
            out.update({"application_no": a.application_no, "parent_name": a.parent_name, "phone": a.phone,
                        "form_number": ((a.extra or {}).get("form") or {}).get("number")})
    return out


@router.post("", status_code=status.HTTP_201_CREATED)
async def collect(
    body: PaymentIn,
    principal: Principal = Depends(_cashier),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    sid = active_school_id(principal)
    # Locked before the duplicate check below: without it two desks (or a
    # double click) both found no paid registration fee and both took one.
    app = await _application(db, body.application_id, lock=True)
    if app.stage == "enrolled":
        raise ValidationError("This child is already a student; collect fees from the fee counter")
    if body.kind != "other":
        dup = (await db.execute(text(
            "SELECT receipt_no FROM admission_payments WHERE application_id = CAST(:a AS uuid) AND kind = :k AND status = 'paid'"
        ), {"a": app.id, "k": body.kind})).first()
        if dup:
            raise ValidationError(f"{KIND_LABEL[body.kind]} is already paid (receipt {dup.receipt_no}); cancel that one first")
    if body.paid_on and body.paid_on > date_cls.today():
        raise ValidationError("The payment date is in the future")
    receipt = await numbering.allocate(db, school_id=sid, doc_type="admission_receipt", session_code=await active_session_code(db))
    row = (await db.execute(text(
        "INSERT INTO admission_payments (school_id, application_id, receipt_no, kind, amount, method, reference, paid_on, "
        "payer_name, applicant_name, class_applied, notes, collected_by) VALUES (:s, CAST(:a AS uuid), :r, :k, :amt, :m, :ref, "
        f":d, :payer, :name, :cls, :n, :by) RETURNING {_COLS}"
    ), {"s": sid, "a": app.id, "r": receipt, "k": body.kind, "amt": body.amount, "m": body.method,
        "ref": (body.reference or "").strip() or None, "d": body.paid_on or date_cls.today(),
        "payer": (body.payer_name or "").strip() or app.parent_name, "name": app.applicant_name, "cls": app.class_applied,
        "n": (body.notes or "").strip() or None, "by": principal.user_id})).one()
    await _refresh_state(db, sid, app)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="admission.payment",
                       entity_type="admission_payment", entity_id=row.id,
                       summary=f"{KIND_LABEL[body.kind]} {body.amount} from {app.applicant_name} ({receipt})")
    return _out(row)


@router.post("/{payment_id}/cancel")
async def cancel(
    payment_id: str,
    body: CancelIn,
    principal: Principal = Depends(_cashier),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    sid = active_school_id(principal)
    row = (await db.execute(text(
        "UPDATE admission_payments SET status = 'cancelled', cancelled_reason = :r, cancelled_at = :at, updated_at = now() "
        f"WHERE id = CAST(:id AS uuid) AND status = 'paid' RETURNING {_COLS}"
    ), {"r": body.reason.strip(), "at": datetime.now(timezone.utc), "id": payment_id})).first()
    if row is None:
        raise NotFoundError("No paid payment with that id")
    if row.application_id:
        await _refresh_state(db, sid, await _application(db, row.application_id))
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="admission.payment_cancel",
                       entity_type="admission_payment", entity_id=row.id, summary=f"Cancelled {row.receipt_no}: {body.reason.strip()}")
    return _out(row)


@router.patch("/applications/{application_id}/seat")
async def set_seat(
    application_id: str,
    body: SeatIn,
    principal: Principal = Depends(_office),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Hold a seat without payment, or let it go. A paid seat confirmation is confirmed
    and is let go only by cancelling that payment."""
    app = await _application(db, application_id)
    seat = dict((app.extra or {}).get("seat") or {})
    if seat.get("status") == "confirmed":
        raise ValidationError("This seat is confirmed by a payment; cancel the seat confirmation payment to let it go")
    if body.status == "none":
        await _set_extra(db, app.id, "seat", None)
        return {"status": None}
    seat.update({"status": body.status, f"{body.status}_on": date_cls.today().isoformat(), "class": app.class_applied})
    await _set_extra(db, app.id, "seat", seat)
    return seat


@router.patch("/applications/{application_id}/form")
async def set_form_returned(
    application_id: str,
    body: FormIn,
    principal: Principal = Depends(_office),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Mark the sold form as returned (filled in), or not. Returning it moves an enquiry
    on to the application stage."""
    app = await _application(db, application_id)
    form = dict((app.extra or {}).get("form") or {})
    if not form.get("sold_on"):
        raise ValidationError("No form has been sold for this enquiry yet; collect the form fee first")
    if body.returned_on and body.returned_on < date_cls.fromisoformat(form["sold_on"]):
        raise ValidationError("The form cannot come back before it was sold")
    form["returned_on"] = body.returned_on.isoformat() if body.returned_on else None
    await _set_extra(db, app.id, "form", form)
    if body.returned_on and app.stage == "enquiry":
        await db.execute(text(
            "UPDATE admission_applications SET stage = 'application', updated_at = now() WHERE id = CAST(:id AS uuid)"
        ), {"id": app.id})
    return form


@router.get("/seats/by-class")
async def seats(
    _: Principal = Depends(_office),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Per class (of the current session where there is one): seats from section capacity,
    students in it, seats held by enquiries (reserved and confirmed), and what is left."""
    rows = (await db.execute(text(
        "SELECT c.id::text, c.name, c.level, COALESCE(SUM(s.capacity),0) AS capacity, "
        "(SELECT COUNT(*) FROM students st JOIN sections s2 ON s2.id = st.section_id "
        " WHERE s2.class_id = c.id AND st.status = 'active') AS filled "
        "FROM classes c LEFT JOIN sections s ON s.class_id = c.id "
        "LEFT JOIN academic_years y ON y.id = c.academic_year_id "
        "WHERE c.academic_year_id IS NULL OR y.is_current OR NOT EXISTS (SELECT 1 FROM academic_years WHERE is_current) "
        "GROUP BY c.id, c.name, c.level ORDER BY c.level, c.name"
    ))).all()
    held = (await db.execute(text(
        "SELECT lower(trim(class_applied)) AS cls, "
        "COUNT(*) FILTER (WHERE extra->'seat'->>'status' = 'reserved') AS reserved, "
        "COUNT(*) FILTER (WHERE extra->'seat'->>'status' = 'confirmed') AS confirmed "
        "FROM admission_applications WHERE stage <> 'enrolled' AND enrolled_student_id IS NULL AND class_applied IS NOT NULL "
        "GROUP BY 1"
    ))).all()
    by = {r.cls: r for r in held}
    out = []
    for r in rows:
        h = by.get(r.name.strip().lower())
        reserved, confirmed = (int(h.reserved), int(h.confirmed)) if h else (0, 0)
        cap, filled = int(r.capacity), int(r.filled)
        out.append({"class_id": r.id, "class_name": r.name, "capacity": cap, "filled": filled,
                    "reserved": reserved, "confirmed": confirmed, "available": cap - filled - confirmed - reserved})
    return out
