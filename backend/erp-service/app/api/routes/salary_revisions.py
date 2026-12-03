"""Pay scales, salary revisions (increments, promotions, revisions) and arrears.

A revision changes an employee's salary components from a date. It records the
change (old and new, why, under which order) and applies it to the employee, where
the payroll run reads their pay. When the date reaches back into months that already
have a payslip, the difference for each of those months is the arrears: the new full
month less the old, for the share of the month that was paid (days worked, and the
part of the first month from the effective date). The next payroll run adds the
arrears to that employee's payslip (with their PF wage share) and records the month
it was paid in, so it is paid once.

The annual increment proposes, for everyone on a pay scale whose increment month it
is, the next step on the scale (an amount or a percentage, never past the maximum);
the school applies it to whom it chooses.

Principal TEST 3 BUG-100 (the flow rebuilt): a revision needs a salary structure
and cannot start in a later month (both checked here, not only on the screen);
the employee's pending payslips from the effective month on are regenerated at
the new pay in the same transaction as the revision; the latest revision can be
undone while nothing at the new pay has been paid; and a pay change made on
Assign Salary Structure is kept in this history too (kind ``structure``).
"""

from __future__ import annotations

import json
import uuid
from calendar import monthrange
from datetime import date as date_cls
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.routes.hr import generate_payslips
from app.models import Staff
from app.schemas import PayrollRunCreate
from app.school_clock import school_now

router = APIRouter(prefix="/api/erp/hr/pay", tags=["salary-revisions"])

_view = require(Permission.HR_READ)
_edit = require(Permission.STAFF_WRITE)

EARNINGS = ("basic", "da", "hra", "otherAllowances")


class ScaleIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    basic_min: Decimal = Field(ge=0, le=Decimal("10000000"))
    basic_max: Decimal | None = Field(default=None, ge=0, le=Decimal("10000000"))
    increment_type: str = Field(default="amount", pattern=r"^(amount|percent)$")
    increment_value: Decimal = Field(default=Decimal(0), ge=0, le=Decimal("1000000"))
    increment_month: int = Field(default=4, ge=1, le=12)
    notes: str | None = Field(default=None, max_length=1000)
    active: bool = True


class Components(BaseModel):
    basic: float = Field(ge=0)
    da: float = Field(default=0, ge=0)
    hra: float = Field(default=0, ge=0)
    otherAllowances: float = Field(default=0, ge=0)
    deductions: float | None = Field(default=None, ge=0)


class RevisionIn(BaseModel):
    staff_id: str
    kind: str = Field(default="revision", pattern=r"^(increment|promotion|revision|scale)$")
    effective_from: date_cls
    components: Components
    pay_scale_id: str | None = None
    reason: str | None = Field(default=None, max_length=500)
    order_no: str | None = Field(default=None, max_length=60)


class IncrementIn(BaseModel):
    month: str = Field(pattern=r"^\d{4}-\d{2}$")
    staff_ids: list[str] = Field(min_length=1, max_length=2000)
    scale_allowances: bool = True
    order_no: str | None = Field(default=None, max_length=60)


def _n(v: Any) -> float:
    try:
        return round(float(v or 0), 2)
    except (TypeError, ValueError):
        return 0.0


def _components(s: Staff) -> dict:
    return _components_of(s.profile)


def _components_of(profile: dict | None) -> dict:
    payroll = (profile or {}).get("payroll") or {}
    comp = payroll.get("components") if isinstance(payroll.get("components"), dict) else {}
    out = {k: _n(comp.get(k)) for k in (*EARNINGS, "deductions")}
    if not out["basic"]:
        out["basic"] = _n(payroll.get("basicSalary"))
    return out


def _gross(c: dict) -> float:
    return sum(_n(c.get(k)) for k in EARNINGS)


def _scale_out(r: Any) -> dict:
    return {"id": r.id, "name": r.name, "basic_min": float(r.basic_min), "basic_max": float(r.basic_max) if r.basic_max is not None else None,
            "increment_type": r.increment_type, "increment_value": float(r.increment_value), "increment_month": r.increment_month,
            "notes": r.notes, "active": r.active}


_SCALE_COLS = "id::text, name, basic_min, basic_max, increment_type, increment_value, increment_month, notes, active"


@router.get("/scales")
async def list_scales(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    rows = (await db.execute(text(f"SELECT {_SCALE_COLS} FROM pay_scales ORDER BY active DESC, basic_min"))).all()
    counts = {r.k: int(r.n) for r in (await db.execute(text(
        "SELECT profile->'payroll'->>'pay_scale_id' AS k, COUNT(*) AS n FROM staff WHERE status = 'active' "
        "AND profile->'payroll'->>'pay_scale_id' IS NOT NULL GROUP BY 1"))).all()}
    return [{**_scale_out(r), "employees": counts.get(r.id, 0)} for r in rows]


@router.post("/scales", status_code=status.HTTP_201_CREATED)
async def create_scale(body: ScaleIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if body.basic_max is not None and body.basic_max < body.basic_min:
        raise ValidationError("The maximum is below the starting basic")
    if (await db.execute(text("SELECT 1 FROM pay_scales WHERE lower(name) = lower(:n)"), {"n": body.name.strip()})).first():
        raise ValidationError("A pay scale with this name already exists")
    r = (await db.execute(text(
        "INSERT INTO pay_scales (school_id, name, basic_min, basic_max, increment_type, increment_value, increment_month, notes, active) "
        f"VALUES (:s, :n, :mn, :mx, :it, :iv, :im, :notes, :a) RETURNING {_SCALE_COLS}"
    ), {"s": active_school_id(principal), "n": body.name.strip(), "mn": body.basic_min, "mx": body.basic_max, "it": body.increment_type,
        "iv": body.increment_value, "im": body.increment_month, "notes": (body.notes or "").strip() or None, "a": body.active})).one()
    return {**_scale_out(r), "employees": 0}


@router.put("/scales/{scale_id}")
async def update_scale(scale_id: str, body: ScaleIn, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if body.basic_max is not None and body.basic_max < body.basic_min:
        raise ValidationError("The maximum is below the starting basic")
    if (await db.execute(text("SELECT 1 FROM pay_scales WHERE lower(name) = lower(:n) AND id <> CAST(:id AS uuid)"),
                         {"n": body.name.strip(), "id": scale_id})).first():
        raise ValidationError("A pay scale with this name already exists")
    r = (await db.execute(text(
        "UPDATE pay_scales SET name = :n, basic_min = :mn, basic_max = :mx, increment_type = :it, increment_value = :iv, "
        f"increment_month = :im, notes = :notes, active = :a, updated_at = now() WHERE id = CAST(:id AS uuid) RETURNING {_SCALE_COLS}"
    ), {"n": body.name.strip(), "mn": body.basic_min, "mx": body.basic_max, "it": body.increment_type, "iv": body.increment_value,
        "im": body.increment_month, "notes": (body.notes or "").strip() or None, "a": body.active, "id": scale_id})).first()
    if r is None:
        raise NotFoundError("Pay scale not found")
    return {**_scale_out(r), "employees": 0}


def scale_delete_problem(on_scale: int, revisions: int) -> str | None:
    """Why a pay scale cannot be deleted, or None when it can (sheet round 9, BUG-86).

    A scale someone is paid on, or one a salary revision names, stays: deleting it
    would leave employees on a scale that is gone and strip the scale from their
    revision history (the foreign key nulls it). It can be marked not in use."""
    if on_scale:
        who = "1 employee is" if on_scale == 1 else f"{on_scale} employees are"
        return f"{who} on this pay scale. Move them to another scale first, or untick In use."
    if revisions:
        return "Salary revisions refer to this pay scale, so it is kept for their history. Untick In use instead."
    return None


@router.delete("/scales/{scale_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_scale(scale_id: str, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> None:
    try:
        scale_id = str(uuid.UUID(str(scale_id)))
    except ValueError:
        raise NotFoundError("Pay scale not found") from None
    if (await db.execute(text("SELECT 1 FROM pay_scales WHERE id = CAST(:id AS uuid)"), {"id": scale_id})).first() is None:
        raise NotFoundError("Pay scale not found")
    on_scale = (await db.execute(text(
        "SELECT COUNT(*) FROM staff WHERE profile->'payroll'->>'pay_scale_id' = :id"), {"id": scale_id})).scalar() or 0
    revisions = (await db.execute(text(
        "SELECT COUNT(*) FROM salary_revisions WHERE pay_scale_id = CAST(:id AS uuid)"), {"id": scale_id})).scalar() or 0
    problem = scale_delete_problem(int(on_scale), int(revisions))
    if problem:
        raise ConflictError(problem)
    await db.execute(text("DELETE FROM pay_scales WHERE id = CAST(:id AS uuid)"), {"id": scale_id})


async def _arrears(db: AsyncSession, staff_id: str, effective: date_cls, old: dict, new: dict) -> list[dict]:
    """For each month PAID from the effective date on: what the new pay would
    have added, for the share of the month that was paid.

    Only paid months (sheet round 9, BUG-100). A month whose payslip is still
    pending is regenerated at the new pay instead (``_pending_months``; the
    Salary Revisions screen does it right after saving), and counting it here as
    well paid that month's difference twice: once on its regenerated slip, and
    again as arrears on the next one."""
    rows = (await db.execute(text(
        "SELECT month, working_days, paid_days FROM payslips WHERE staff_id = CAST(:s AS uuid) AND month >= :m "
        "AND status = 'paid' ORDER BY month"
    ), {"s": staff_id, "m": effective.strftime("%Y-%m")})).all()
    d_gross = _gross(new) - _gross(old)
    d_pf = (_n(new.get("basic")) + _n(new.get("da"))) - (_n(old.get("basic")) + _n(old.get("da")))
    out = []
    for r in rows:
        y, m = int(r.month[:4]), int(r.month[5:7])
        days = monthrange(y, m)[1]
        part = 1.0
        if (y, m) == (effective.year, effective.month) and effective.day > 1:
            part = (days - effective.day + 1) / days
        paid = (float(r.paid_days) / r.working_days) if r.working_days and r.paid_days is not None else 1.0
        share = part * paid
        amt = round(d_gross * share)
        if amt:
            out.append({"month": r.month, "share": round(share, 4), "amount": amt, "pf_wage": round(d_pf * share)})
    return out


async def _pending_months(db: AsyncSession, staff_id: str, effective: date_cls) -> list[str]:
    """Months from the effective date on whose payslip is generated and not yet
    paid: they still carry the old pay and are to be regenerated at the new."""
    rows = (await db.execute(text(
        "SELECT month FROM payslips WHERE staff_id = CAST(:s AS uuid) AND month >= :m AND status <> 'paid' ORDER BY month"
    ), {"s": staff_id, "m": effective.strftime("%Y-%m")})).all()
    return [r.month for r in rows]


async def _staff(db: AsyncSession, staff_id: str) -> Staff:
    s = (await db.execute(select(Staff).where(Staff.id == staff_id))).scalar_one_or_none()
    if s is None:
        raise NotFoundError("Employee not found")
    return s


async def _scale(db: AsyncSession, scale_id: str | None) -> Any:
    if not scale_id:
        return None
    sc = (await db.execute(text(f"SELECT {_SCALE_COLS} FROM pay_scales WHERE id = CAST(:id AS uuid)"), {"id": scale_id})).first()
    if sc is None:
        raise NotFoundError("Pay scale not found")
    return sc


def _check_scale(sc: Any, basic: float) -> None:
    if sc is None:
        return
    if basic < float(sc.basic_min) or (sc.basic_max is not None and basic > float(sc.basic_max)):
        hi = f"Rs {float(sc.basic_max):,.0f}" if sc.basic_max is not None else "no maximum"
        raise ValidationError(f"Basic is outside {sc.name} (Rs {float(sc.basic_min):,.0f} to {hi})")


def has_structure(profile: dict | None) -> bool:
    """Assign Salary Structure has given the employee their heads. Without them
    payroll pays a basic with flat allowances, which a revision would drop."""
    comp = ((profile or {}).get("payroll") or {}).get("components")
    return isinstance(comp, dict) and len(comp) > 0


def no_structure_problem(s: Staff) -> str | None:
    if has_structure(s.profile):
        return None
    return (f"{s.first_name} has no salary structure yet, so there is no pay to revise. "
            "Assign one on Employee Salary > Assign Salary Structure, then revise it here.")


def _month_end(today: date_cls) -> date_cls:
    return date_cls(today.year, today.month, monthrange(today.year, today.month)[1])


def future_problem(effective: date_cls, today: date_cls) -> str | None:
    """A revision changes every salary generated once it is saved, so one from
    a later month would already pay this month at the new figures."""
    if effective > _month_end(today):
        return (f"A revision cannot start in a later month ({effective:%b %Y}): it changes every salary "
                "generated once it is saved. Save it in the month it starts.")
    return None


async def _regenerate(db: AsyncSession, principal: Principal, s: Staff, months: list[str]) -> list[str]:
    """The employee's pending payslips for these months, made again from their
    pay as it now is, inside the caller's transaction (the screen used to do it
    after saving, one call a month, and a failure left the old pay on them)."""
    if s.status != "active" or not months:
        return []
    for m in months:
        await generate_payslips(db, principal, PayrollRunCreate(month=m, staff_id=str(s.id), replace=True))
    return months


@router.post("/revisions/preview")
async def preview_revision(body: RevisionIn, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    s = await _staff(db, body.staff_id)
    for problem in (no_structure_problem(s), future_problem(body.effective_from, school_now().date())):
        if problem:
            raise ValidationError(problem)
    _check_scale(await _scale(db, body.pay_scale_id), body.components.basic)
    old = _components(s)
    new = {**old, **body.components.model_dump(exclude_none=True)}
    arrears = await _arrears(db, str(s.id), body.effective_from, old, new)
    return {"old": old, "new": new, "old_gross": _gross(old), "new_gross": _gross(new),
            "arrears": arrears, "arrears_total": sum(a["amount"] for a in arrears),
            "pending_months": await _pending_months(db, str(s.id), body.effective_from)}


async def _apply(db: AsyncSession, principal: Principal, s: Staff, kind: str, effective: date_cls, new_comp: dict,
                 scale_id: str | None, reason: str | None, order_no: str | None) -> dict:
    for problem in (no_structure_problem(s), future_problem(effective, school_now().date())):
        if problem:
            raise ValidationError(problem)
    old = _components(s)
    new = {**old, **new_comp}
    if _gross(new) == _gross(old) and _n(new.get("deductions")) == _n(old.get("deductions")) and kind != "scale":
        raise ValidationError(f"{s.first_name}'s pay would not change")
    if _n(new.get("basic")) <= 0:
        # A structure needs a basic (Assign Salary Structure refuses 0); 0 here made every payslip zero.
        raise ValidationError("Basic must be more than 0")
    arrears = await _arrears(db, str(s.id), effective, old, new)
    total = sum(a["amount"] for a in arrears)
    pf_wage = sum(a["pf_wage"] for a in arrears)
    profile = dict(s.profile or {})
    payroll = dict(profile.get("payroll") or {})
    # What Undo puts back besides the components.
    previous = {k: payroll.get(k) for k in ("basicSalary", "pay_scale_id", "revised_on")}
    rid = (await db.execute(text(
        "INSERT INTO salary_revisions (school_id, staff_id, kind, effective_from, old_components, new_components, pay_scale_id, reason, "
        "order_no, arrears, arrears_total, arrears_pf_wage, created_by, previous_pay) VALUES (:sch, CAST(:s AS uuid), :k, :e, CAST(:o AS jsonb), "
        "CAST(:n AS jsonb), CAST(:sc AS uuid), :r, :ord, CAST(:a AS jsonb), :t, :pf, :by, CAST(:prev AS jsonb)) RETURNING id::text"
    ), {"sch": active_school_id(principal), "s": str(s.id), "k": kind, "e": effective, "o": json.dumps(old), "n": json.dumps(new),
        "sc": scale_id, "r": (reason or "").strip() or None, "ord": (order_no or "").strip() or None, "a": json.dumps(arrears),
        "t": total, "pf": pf_wage, "by": principal.user_id, "prev": json.dumps(previous)})).scalar_one()
    payroll["components"] = {**(payroll.get("components") or {}), **new}
    payroll["basicSalary"] = new["basic"]
    payroll["revised_on"] = effective.isoformat()
    if scale_id:
        payroll["pay_scale_id"] = scale_id
    profile["payroll"] = payroll
    s.profile = profile
    await db.flush()
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action=f"salary.{kind}",
                       entity_type="staff", entity_id=str(s.id),
                       summary=f"{s.first_name} {s.last_name or ''}: gross {_gross(old):,.0f} to {_gross(new):,.0f} from {effective}"
                               + (f", arrears {total:,.0f}" if total else ""))
    pending = await _pending_months(db, str(s.id), effective)
    regenerated = await _regenerate(db, principal, s, pending)
    paid_in = (await db.execute(text("SELECT arrears_paid_in FROM salary_revisions WHERE id = CAST(:id AS uuid)"), {"id": rid})).scalar()
    return {"id": rid, "staff_id": str(s.id), "old_gross": _gross(old), "new_gross": _gross(new), "arrears_total": total, "arrears": arrears,
            "pending_months": pending, "regenerated": regenerated, "arrears_paid_in": paid_in}


@router.post("/revisions", status_code=status.HTTP_201_CREATED)
async def create_revision(body: RevisionIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    s = await _staff(db, body.staff_id)
    _check_scale(await _scale(db, body.pay_scale_id), body.components.basic)
    return await _apply(db, principal, s, body.kind, body.effective_from, body.components.model_dump(exclude_none=True),
                        body.pay_scale_id, body.reason, body.order_no)


@router.get("/revisions")
async def list_revisions(
    staff_id: str | None = None,
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    sql = ("SELECT r.id::text, r.staff_id::text, r.kind, r.effective_from, r.old_components, r.new_components, r.reason, r.order_no, "
           "r.arrears, r.arrears_total, r.arrears_paid_in, r.created_at, r.undone_at, s.first_name, s.last_name, s.employee_no, p.name AS scale, "
           f"{_LATER} AS later, {_PAID_AT_NEW} AS paid_at_new "
           "FROM salary_revisions r JOIN staff s ON s.id = r.staff_id LEFT JOIN pay_scales p ON p.id = r.pay_scale_id")
    params: dict = {}
    if staff_id:
        sql += " WHERE r.staff_id = CAST(:s AS uuid)"
        params["s"] = staff_id
    rows = (await db.execute(text(sql + " ORDER BY r.effective_from DESC, r.created_at DESC LIMIT 500"), params)).all()
    return [{
        "id": r.id, "staff_id": r.staff_id, "name": f"{r.first_name} {r.last_name or ''}".strip(), "employee_no": r.employee_no,
        "kind": r.kind, "effective_from": r.effective_from.isoformat(), "old_gross": _gross(r.old_components or {}),
        "new_gross": _gross(r.new_components or {}), "old": r.old_components, "new": r.new_components, "reason": r.reason,
        "order_no": r.order_no, "scale": r.scale, "arrears": r.arrears or [], "arrears_total": float(r.arrears_total or 0),
        "arrears_paid_in": r.arrears_paid_in,
        "undone_at": r.undone_at.isoformat() if r.undone_at else None,
        "undo_problem": (problem := undo_problem(r.kind, r.undone_at is not None, bool(r.later), bool(r.paid_at_new))),
        "can_undo": problem is None,
    } for r in rows]


# A later revision of the same employee that still stands, and a payslip paid
# at this revision's pay: generated once it was saved (from its month on), or
# the one its arrears were paid on. Shared by History and Undo (alias r).
_LATER = ("EXISTS (SELECT 1 FROM salary_revisions r2 WHERE r2.staff_id = r.staff_id AND r2.undone_at IS NULL "
          "AND r2.created_at > r.created_at)")
_PAID_AT_NEW = ("EXISTS (SELECT 1 FROM payslips p WHERE p.staff_id = r.staff_id AND p.status = 'paid' AND "
                "((p.created_at >= r.created_at AND p.month >= to_char(r.effective_from, 'YYYY-MM')) OR p.month = r.arrears_paid_in))")


def undo_problem(kind: str, undone: bool, later: bool, paid_at_new: bool) -> str | None:
    """Why a revision cannot be undone, or None when it can."""
    if undone:
        return "Already undone."
    if kind == "structure":
        return "Changed on Assign Salary Structure: assign the structure again there to change it back."
    if later:
        return "Only the employee's latest change to pay can be undone."
    if paid_at_new:
        return "A salary at this pay has already been paid, so it can no longer be undone. Make a new revision instead."
    return None


@router.post("/revisions/{revision_id}/undo")
async def undo_revision(revision_id: str, principal: Principal = Depends(_edit),
                        db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Take back an employee's latest revision: their pay goes back to what it
    was, its arrears are no longer owed, their pending payslips from its month
    on are made again at that pay (same transaction), and History keeps it,
    marked undone. Refused once a salary at the new pay has been paid."""
    try:
        revision_id = str(uuid.UUID(str(revision_id)))
    except ValueError:
        raise NotFoundError("Revision not found") from None
    r = (await db.execute(text(
        "SELECT r.id::text, r.staff_id::text, r.kind, r.effective_from, r.old_components, r.new_components, r.previous_pay, "
        f"r.arrears_paid_in, r.undone_at, {_LATER} AS later, {_PAID_AT_NEW} AS paid_at_new "
        "FROM salary_revisions r WHERE r.id = CAST(:id AS uuid) FOR UPDATE OF r"
    ), {"id": revision_id})).first()
    if r is None:
        raise NotFoundError("Revision not found")
    problem = undo_problem(r.kind, r.undone_at is not None, bool(r.later), bool(r.paid_at_new))
    if problem:
        raise ConflictError(problem)
    s = await _staff(db, r.staff_id)
    old = {k: _n((r.old_components or {}).get(k)) for k in (*EARNINGS, "deductions")}
    profile = dict(s.profile or {})
    payroll = dict(profile.get("payroll") or {})
    payroll["components"] = {**(payroll.get("components") or {}), **old}
    prev = r.previous_pay if isinstance(r.previous_pay, dict) else None
    payroll["basicSalary"] = prev.get("basicSalary") if prev and prev.get("basicSalary") is not None else old["basic"]
    if prev is not None:  # a revision saved before Undo existed keeps the pay scale it set
        for k in ("pay_scale_id", "revised_on"):
            if prev.get(k) is None:
                payroll.pop(k, None)
            else:
                payroll[k] = prev[k]
    profile["payroll"] = payroll
    s.profile = profile
    await db.execute(text(
        "UPDATE salary_revisions SET undone_at = now(), undone_by = :by, arrears_paid_in = NULL, updated_at = now() "
        "WHERE id = CAST(:id AS uuid)"
    ), {"by": principal.user_id, "id": revision_id})
    await db.flush()
    months = await _pending_months(db, str(s.id), r.effective_from)
    if r.arrears_paid_in and r.arrears_paid_in not in months:
        # The pending payslip its arrears went onto, before its month.
        if (await db.execute(text(
            "SELECT 1 FROM payslips WHERE staff_id = CAST(:s AS uuid) AND month = :m AND status <> 'paid'"
        ), {"s": str(s.id), "m": r.arrears_paid_in})).first():
            months = sorted([*months, r.arrears_paid_in])
    regenerated = await _regenerate(db, principal, s, months)
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="salary.undo",
                       entity_type="staff", entity_id=str(s.id),
                       summary=f"{s.first_name} {s.last_name or ''}: {r.kind} from {r.effective_from} undone, gross "
                               f"{_gross(r.new_components or {}):,.0f} back to {_gross(old):,.0f}")
    return {"id": revision_id, "staff_id": str(s.id), "gross": _gross(old), "regenerated": regenerated}


async def record_structure_change(db: AsyncSession, principal: Principal, s: Staff, before: dict | None) -> str | None:
    """Assign Salary Structure changed the pay of an employee who already had a
    structure: keep it in the revision history (kind ``structure``, no arrears),
    so no change to pay goes unrecorded. Called by PATCH /staff/{id} once the
    profile is merged; nothing is written when the pay did not change."""
    if not has_structure(before):
        return None
    old, new = _components_of(before), _components_of(s.profile)
    if _gross(old) == _gross(new) and old["deductions"] == new["deductions"]:
        return None
    payroll = (s.profile or {}).get("payroll") or {}
    eff = str(payroll.get("effectiveFrom") or "")
    try:
        effective = date_cls(int(eff[:4]), int(eff[5:7]), 1)
    except ValueError:
        effective = school_now().date()
    template = str(payroll.get("template") or "").strip()
    reason = "Salary structure assigned" + (f": {template}" if template else "")
    remarks = str(payroll.get("remarks") or "").strip()
    if remarks:
        reason += f" ({remarks})"
    return (await db.execute(text(
        "INSERT INTO salary_revisions (school_id, staff_id, kind, effective_from, old_components, new_components, reason, created_by) "
        "VALUES (:sch, CAST(:s AS uuid), 'structure', :e, CAST(:o AS jsonb), CAST(:n AS jsonb), :r, :by) RETURNING id::text"
    ), {"sch": active_school_id(principal), "s": str(s.id), "e": effective, "o": json.dumps(old), "n": json.dumps(new),
        "r": reason[:500], "by": principal.user_id})).scalar_one()


def _next_basic(sc: Any, basic: float) -> float:
    step = basic * float(sc.increment_value) / 100 if sc.increment_type == "percent" else float(sc.increment_value)
    nb = round(basic + step)
    if sc.basic_max is not None:
        nb = min(nb, round(float(sc.basic_max)))
    return float(nb)


@router.get("/increments")
async def increments_due(
    month: str = Query(..., pattern=r"^\d{4}-\d{2}$"),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Everyone on an active pay scale whose increment month this is, and the next step."""
    y, m = int(month[:4]), int(month[5:7])
    first = date_cls(y, m, 1)
    scales = {r.id: r for r in (await db.execute(text(f"SELECT {_SCALE_COLS} FROM pay_scales WHERE active AND increment_month = :m"), {"m": m})).all()}
    if not scales:
        return []
    done = {r[0] for r in (await db.execute(text(
        "SELECT staff_id::text FROM salary_revisions WHERE kind = 'increment' AND undone_at IS NULL AND effective_from >= :a AND effective_from < :b"
    ), {"a": first, "b": date_cls(y + (m == 12), m % 12 + 1, 1)})).all()}
    out = []
    for s in (await db.execute(select(Staff).where(Staff.status == "active").order_by(Staff.first_name))).scalars():
        sid = ((s.profile or {}).get("payroll") or {}).get("pay_scale_id")
        sc = scales.get(sid)
        if sc is None:
            continue
        c = _components(s)
        nb = _next_basic(sc, c["basic"])
        out.append({"staff_id": str(s.id), "name": f"{s.first_name} {s.last_name or ''}".strip(), "employee_no": s.employee_no,
                    "scale": sc.name, "basic": c["basic"], "new_basic": nb, "at_max": nb <= c["basic"], "done": str(s.id) in done})
    return out


@router.post("/increments")
async def apply_increments(body: IncrementIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    y, m = int(body.month[:4]), int(body.month[5:7])
    effective = date_cls(y, m, 1)
    problem = future_problem(effective, school_now().date())
    if problem:
        raise ValidationError(problem)
    due = {x["staff_id"]: x for x in await increments_due(body.month, principal, db)}
    applied, skipped = [], []
    for sid in dict.fromkeys(body.staff_ids):
        x = due.get(sid)
        if x is None or x["done"] or x["at_max"]:
            skipped.append({"staff_id": sid, "why": "not due" if x is None else "already given" if x["done"] else "at the top of the scale"})
            continue
        s = await _staff(db, sid)
        if not has_structure(s.profile):
            skipped.append({"staff_id": sid, "why": "no salary structure"})
            continue
        c = _components(s)
        new = {"basic": x["new_basic"]}
        if body.scale_allowances and c["basic"]:
            f = x["new_basic"] / c["basic"]
            new.update({"da": round(c["da"] * f), "hra": round(c["hra"] * f)})
        sc_id = ((s.profile or {}).get("payroll") or {}).get("pay_scale_id")
        applied.append(await _apply(db, principal, s, "increment", effective, new, sc_id, f"Annual increment {body.month}", body.order_no))
    return {"applied": applied, "skipped": skipped, "arrears_total": sum(a["arrears_total"] for a in applied)}
