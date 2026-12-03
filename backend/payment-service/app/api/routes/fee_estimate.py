"""Fee estimator: what a year at the school costs for a class, for a family enquiring.

Built from the school's own fee structures (Fees > Fee Structure): for each fee
component, the most specific structure that applies (this class over all classes,
a matching student category over the general one), times how often it falls due in
a session; a CUSTOM structure is the sum of its installments. Taxable components
carry their tax. Components in an optional category (transport, hostel, mess) are
listed apart, so the office can add only what the family will use. The application
form and registration fees from Admission Settings are shown as paid before
admission. Concessions are not applied: they depend on the child.
"""

from __future__ import annotations

from datetime import date as date_cls
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from skolar_common.rbac import Permission, Principal
from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_tenant_db, require
from app.fee_engine import PERIODS_PER_YEAR, money
from app.models import FeeComponent, FeeStructure, FeeStructureInstallment

router = APIRouter(prefix="/api/payments", tags=["fee-estimate"])

_read = require(Permission.FEE_READ)

OPTIONAL = ("transport", "hostel", "mess", "optional", "activity", "uniform", "books")
FREQ_LABEL = {"ONE_TIME": "Once", "MONTHLY": "Monthly", "QUARTERLY": "Quarterly", "HALF_YEARLY": "Half-yearly",
              "YEARLY": "Yearly", "CUSTOM": "In installments"}


def _setting_amount(v: object) -> Decimal:
    try:
        n = Decimal(str(v or "0").strip() or "0")
    except Exception:  # noqa: BLE001 - a setting someone typed words into is "not charged"
        return Decimal(0)
    return n if n > 0 else Decimal(0)


def _admission_fee_for(settings: dict, class_name: str | None) -> Decimal:
    """The class's own admission fee when Admission Settings gives it one (0 there
    means that class pays none), otherwise the default ``fee``. Mirrors
    ``admissionFeeOf`` in the website's lib/admission-fee.ts, which bills it."""
    own = (settings.get("classFees") or {}) if isinstance(settings.get("classFees"), dict) else {}
    raw = own.get(class_name) if class_name else None
    if raw is not None and str(raw).strip() != "":
        return _setting_amount(raw)
    return _setting_amount(settings.get("fee"))


@router.get("/fee-estimate")
async def fee_estimate(
    class_id: str,
    academic_year_id: str | None = None,
    student_category: str | None = None,
    include: str | None = Query(default=None, description="Optional categories to add, comma-separated"),
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    today = date_cls.today()
    stmt = select(FeeStructure).where(
        FeeStructure.is_active.is_(True),
        or_(FeeStructure.class_id == class_id, FeeStructure.class_id.is_(None)),
        or_(FeeStructure.effective_to.is_(None), FeeStructure.effective_to >= today),
    )
    if academic_year_id:
        stmt = stmt.where(or_(FeeStructure.academic_year_id == academic_year_id, FeeStructure.academic_year_id.is_(None)))
    cat = (student_category or "").strip().lower() or None
    stmt = stmt.where(or_(FeeStructure.student_category.is_(None), FeeStructure.student_category == "",
                          *( [FeeStructure.student_category.ilike(cat)] if cat else [] )))
    rows = list((await db.execute(stmt)).scalars())
    comps: dict = {}
    if rows:
        comps = {c.id: c for c in (await db.execute(select(FeeComponent).where(FeeComponent.id.in_({r.component_id for r in rows})))).scalars()}
    inst: dict = {}
    if rows:
        for i in (await db.execute(select(FeeStructureInstallment).where(
                FeeStructureInstallment.structure_id.in_([r.id for r in rows])).order_by(FeeStructureInstallment.seq))).scalars():
            inst.setdefault(i.structure_id, []).append(i)

    # The most specific structure per component.
    def rank(r: FeeStructure) -> int:
        return (2 if r.class_id else 0) + (1 if (r.student_category or "").strip() else 0)

    best: dict = {}
    for r in rows:
        c = comps.get(r.component_id)
        if c is None or not c.is_active:
            continue
        if r.component_id not in best or rank(r) > rank(best[r.component_id]):
            best[r.component_id] = r
    wanted = {x.strip().lower() for x in (include or "").split(",") if x.strip()}
    lines, optional_cats = [], set()
    for r in best.values():
        c = comps[r.component_id]
        category = (c.category or "").strip().lower()
        is_optional = category in OPTIONAL
        if is_optional:
            optional_cats.add(category)
        parts = inst.get(r.id) or []
        if r.frequency == "CUSTOM" and parts:
            per, times, year = None, len(parts), sum((money(p.amount) for p in parts), Decimal(0))
        else:
            per = money(r.amount)
            times = PERIODS_PER_YEAR.get(r.frequency, 1)
            year = per * times
        tax = money(year * Decimal(c.tax_rate or 0) / 100) if c.taxable else Decimal(0)
        lines.append({
            "component": c.name, "code": c.code, "category": category or None, "optional": is_optional,
            "included": (not is_optional) or category in wanted,
            "frequency": r.frequency, "frequency_label": FREQ_LABEL.get(r.frequency, r.frequency),
            "per_occurrence": float(per) if per is not None else None, "times": times,
            "installments": [{"label": p.label, "amount": float(money(p.amount)), "due_date": p.due_date.isoformat() if p.due_date else None} for p in parts],
            "annual": float(year), "tax": float(tax), "one_time": r.frequency == "ONE_TIME", "refundable": c.refundable,
            "tax_rate": float(c.tax_rate or 0) if c.taxable else 0.0,
            "order": c.display_order,
        })
    lines.sort(key=lambda x: (x["optional"], x["order"], x["component"]))
    inc = [x for x in lines if x["included"]]
    one_time = sum(x["annual"] + x["tax"] for x in inc if x["one_time"])
    recurring = sum(x["annual"] + x["tax"] for x in inc if not x["one_time"])
    monthly = sum((x["per_occurrence"] or 0) * (1 + x["tax_rate"] / 100) for x in inc if x["frequency"] == "MONTHLY")

    settings = (await db.execute(text(
        "SELECT value FROM school_settings WHERE key = 'admission_settings' LIMIT 1"
    ))).scalar_one_or_none() or {}
    before = [
        {"label": label, "amount": float(_setting_amount(settings.get(key)))}
        for key, label in (("formFee", "Application form"), ("registrationFee", "Registration"))
        if _setting_amount(settings.get(key)) > 0
    ]
    seat = float(_setting_amount(settings.get("seatFee")))
    # The admission fee is charged once, from Admission Settings, unless the fee
    # structures already carry it as a one-time component: the class's own fee
    # (Seat Intake by Class, keyed by class name) when it has one, else the default.
    in_structures = any(x["one_time"] and "admission" in x["component"].lower() for x in lines)
    class_name = (await db.execute(text(
        "SELECT name FROM classes WHERE id::text = :c LIMIT 1"
    ), {"c": class_id})).scalar_one_or_none()
    admission_fee = 0.0 if in_structures else float(_admission_fee_for(settings, class_name))
    return {
        "class_id": class_id, "lines": lines, "optional_categories": sorted(optional_cats),
        "one_time_total": round(one_time, 2), "recurring_total": round(recurring, 2),
        "first_year_total": round(one_time + recurring + admission_fee, 2), "monthly_total": round(monthly, 2),
        "before_admission": before, "admission_fee": admission_fee, "seat_confirmation": seat,
        "has_structures": bool(lines),
    }
