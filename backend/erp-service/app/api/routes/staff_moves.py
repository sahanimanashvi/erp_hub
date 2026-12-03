"""Staff transfers, and an employee's way out of the school.

Transfer: a move to another department, designation or campus, from a date, under an
order. It records what each was and what it became, and applies it to the employee.

Exit: a resignation (or retirement, termination, end of contract) is recorded with
its notice and last working day; the school accepts it (or it is withdrawn); a
clearance checklist is worked through; the full and final settlement is worked out
(suggested here, adjusted by the office, then saved); and completing it marks the
employee inactive with their leaving date and suspends their login to this school.

The settlement suggests, and the office decides:
  payable      salary for the days worked in the last month (when not yet on a
               payslip), payslips not yet paid, leave encashment on the remaining
               balance, and gratuity (Payment of Gratuity Act: 15/26 of the last
               basic + DA for each completed year, six months or more counting as a
               year, from five years of service, or any length on death; capped at
               Rs 20 lakh)
  recoverable  pay for the notice not served (resignation), and approved staff loans
"""

from __future__ import annotations

import json
from calendar import monthrange
from datetime import date as date_cls
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.routes.hr import ANNUAL_LEAVE_ALLOTMENT
from app.models import Staff
from app.school_clock import school_now
from app.staff_notices import KIND_EMPLOYMENT, exit_notice, notify_staff

router = APIRouter(prefix="/api/erp/hr/moves", tags=["staff-moves"])

_view = require(Permission.HR_READ)
_edit = require(Permission.STAFF_WRITE)

KINDS = {"resignation": "Resignation", "retirement": "Retirement", "termination": "Termination",
         "contract_end": "End of contract", "death": "Death in service", "other": "Other"}
CLEARANCE = [
    ("handover", "Classes, records and duties handed over"),
    ("assets", "ID card, keys and school property returned"),
    ("library", "Library books returned"),
    ("accounts", "Advances and loans settled"),
    ("access", "E-mail and system access handed back"),
    ("settlement", "Full and final settlement worked out"),
    ("letters", "Relieving and experience letters issued"),
]
GRATUITY_CAP = 2000000


def _n(v: Any) -> float:
    try:
        return round(float(v or 0), 2)
    except (TypeError, ValueError):
        return 0.0


def _name(s: Staff) -> str:
    return f"{s.first_name} {s.last_name or ''}".strip()


async def _staff(db: AsyncSession, staff_id: str) -> Staff:
    s = (await db.execute(select(Staff).where(Staff.id == staff_id))).scalar_one_or_none()
    if s is None:
        raise NotFoundError("Employee not found")
    return s


# --------------------------------------------------------------------------- transfers

class TransferIn(BaseModel):
    staff_id: str
    effective_from: date_cls
    to_department: str | None = Field(default=None, max_length=120)
    to_designation: str | None = Field(default=None, max_length=64)
    to_campus: str | None = Field(default=None, max_length=120)
    order_no: str | None = Field(default=None, max_length=60)
    reason: str | None = Field(default=None, max_length=500)


@router.get("/transfers")
async def list_transfers(
    staff_id: str | None = None,
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    sql = ("SELECT t.*, t.id::text AS tid, t.staff_id::text AS sid, s.first_name, s.last_name, s.employee_no "
           "FROM staff_transfers t JOIN staff s ON s.id = t.staff_id")
    p: dict = {}
    if staff_id:
        sql += " WHERE t.staff_id = CAST(:s AS uuid)"
        p["s"] = staff_id
    rows = (await db.execute(text(sql + " ORDER BY t.effective_from DESC, t.created_at DESC LIMIT 500"), p)).mappings().all()
    return [{
        "id": r["tid"], "staff_id": r["sid"], "name": f"{r['first_name']} {r['last_name'] or ''}".strip(), "employee_no": r["employee_no"],
        "effective_from": r["effective_from"].isoformat(), "order_no": r["order_no"], "reason": r["reason"],
        "changes": [{"what": w, "from": r[f"from_{k}"], "to": r[f"to_{k}"]} for k, w in (("department", "Department"), ("designation", "Designation"), ("campus", "Campus")) if r[f"to_{k}"] is not None],
    } for r in rows]


@router.post("/transfers", status_code=status.HTTP_201_CREATED)
async def create_transfer(body: TransferIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    s = await _staff(db, body.staff_id)
    if s.status != "active":
        raise ValidationError(f"{_name(s)} is not an active employee")
    # The transfer is applied to the employee as it is saved, so it cannot take
    # effect on a day already gone: the records kept since then (attendance,
    # payroll, the old department's lists) would say otherwise.
    if body.effective_from < school_now().date():
        raise ValidationError("A transfer cannot take effect in the past. Pick today or a later date.")
    prof = dict(s.profile or {})
    cur = {"department": prof.get("department") or None, "designation": s.designation, "campus": prof.get("campus") or None}
    to = {k: (getattr(body, f"to_{k}") or "").strip() or None for k in ("department", "designation", "campus")}
    changed = {k: v for k, v in to.items() if v is not None and v != cur[k]}
    if not changed:
        raise ValidationError("Nothing changes: pick a new department, designation or campus")
    tid = (await db.execute(text(
        "INSERT INTO staff_transfers (school_id, staff_id, effective_from, from_department, to_department, from_designation, to_designation, "
        "from_campus, to_campus, order_no, reason, created_by) VALUES (:sch, CAST(:s AS uuid), :e, :fd, :td, :fg, :tg, :fc, :tc, :o, :r, :by) RETURNING id::text"
    ), {"sch": active_school_id(principal), "s": str(s.id), "e": body.effective_from,
        "fd": cur["department"] if "department" in changed else None, "td": changed.get("department"),
        "fg": cur["designation"] if "designation" in changed else None, "tg": changed.get("designation"),
        "fc": cur["campus"] if "campus" in changed else None, "tc": changed.get("campus"),
        "o": (body.order_no or "").strip() or None, "r": (body.reason or "").strip() or None, "by": principal.user_id})).scalar_one()
    if "designation" in changed:
        s.designation = changed["designation"]
    for k in ("department", "campus"):
        if k in changed:
            prof[k] = changed[k]
    s.profile = prof
    await db.flush()
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="staff.transfer",
                       entity_type="staff", entity_id=str(s.id),
                       summary=f"{_name(s)}: " + "; ".join(f"{k} {cur[k] or '-'} to {v}" for k, v in changed.items()) + f" from {body.effective_from}")
    return {"id": tid, "staff_id": str(s.id), "changes": changed}


# --------------------------------------------------------------------------- exits

class ExitIn(BaseModel):
    staff_id: str
    kind: str = Field(default="resignation", pattern=r"^(resignation|retirement|termination|contract_end|death|other)$")
    submitted_on: date_cls
    last_working_day: date_cls
    notice_days: int = Field(default=30, ge=0, le=365)
    reason: str | None = Field(default=None, max_length=2000)


class ExitPatch(BaseModel):
    status: str | None = Field(default=None, pattern=r"^(accepted|withdrawn)$")
    last_working_day: date_cls | None = None
    notice_days: int | None = Field(default=None, ge=0, le=365)
    notes: str | None = Field(default=None, max_length=2000)


class ClearanceIn(BaseModel):
    items: list[dict] = Field(min_length=1, max_length=40)


class SettlementLine(BaseModel):
    key: str = Field(max_length=40)
    label: str = Field(max_length=200)
    kind: str = Field(pattern=r"^(payable|recoverable)$")
    amount: float = Field(ge=0, le=100000000)
    basis: str | None = Field(default=None, max_length=300)


class SettlementIn(BaseModel):
    lines: list[SettlementLine] = Field(max_length=40)


_EXIT_COLS = ("e.id::text AS id, e.staff_id::text AS staff_id, e.kind, e.submitted_on, e.reason, e.notice_days, e.last_working_day, "
              "e.status, e.decided_on, e.clearance, e.settlement, e.completed_on, e.notes, s.first_name, s.last_name, s.employee_no, s.designation")


def _exit_out(r: Any) -> dict:
    served = (r.last_working_day - r.submitted_on).days
    clearance = r.clearance or []
    return {
        "id": r.id, "staff_id": r.staff_id, "name": f"{r.first_name} {r.last_name or ''}".strip(), "employee_no": r.employee_no,
        "designation": r.designation, "kind": r.kind, "kind_label": KINDS.get(r.kind, r.kind), "submitted_on": r.submitted_on.isoformat(),
        "reason": r.reason, "notice_days": r.notice_days, "notice_served": max(0, served), "last_working_day": r.last_working_day.isoformat(),
        "status": r.status, "decided_on": r.decided_on.isoformat() if r.decided_on else None, "clearance": clearance,
        "cleared": sum(1 for c in clearance if c.get("done")), "settlement": r.settlement or {},
        "completed_on": r.completed_on.isoformat() if r.completed_on else None, "notes": r.notes,
    }


async def _exit(db: AsyncSession, exit_id: str) -> Any:
    r = (await db.execute(text(f"SELECT {_EXIT_COLS} FROM staff_exits e JOIN staff s ON s.id = e.staff_id WHERE e.id = CAST(:id AS uuid)"),
                          {"id": exit_id})).first()
    if r is None:
        raise NotFoundError("Not found")
    return r


@router.get("/exits")
async def list_exits(
    status_filter: str | None = Query(default=None, alias="status", pattern=r"^(submitted|accepted|withdrawn|completed|open)$"),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    sql = f"SELECT {_EXIT_COLS} FROM staff_exits e JOIN staff s ON s.id = e.staff_id"
    p: dict = {}
    if status_filter == "open":
        sql += " WHERE e.status IN ('submitted','accepted')"
    elif status_filter:
        sql += " WHERE e.status = :st"
        p["st"] = status_filter
    rows = (await db.execute(text(sql + " ORDER BY e.last_working_day DESC LIMIT 500"), p)).all()
    return [_exit_out(r) for r in rows]


@router.post("/exits", status_code=status.HTTP_201_CREATED)
async def create_exit(body: ExitIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    s = await _staff(db, body.staff_id)
    if s.status != "active":
        raise ValidationError(f"{_name(s)} is not an active employee")
    if body.last_working_day < body.submitted_on:
        raise ValidationError("The last working day is before the date it was submitted")
    if (await db.execute(text("SELECT 1 FROM staff_exits WHERE staff_id = CAST(:s AS uuid) AND status IN ('submitted','accepted')"), {"s": str(s.id)})).first():
        raise ConflictError(f"{_name(s)} already has a leaving in progress")
    clearance = [{"key": k, "label": label, "done": False, "notes": None, "done_on": None} for k, label in CLEARANCE]
    eid = (await db.execute(text(
        "INSERT INTO staff_exits (school_id, staff_id, kind, submitted_on, reason, notice_days, last_working_day, clearance, created_by) "
        "VALUES (:sch, CAST(:s AS uuid), :k, :sub, :r, :nd, :lwd, CAST(:c AS jsonb), :by) RETURNING id::text"
    ), {"sch": active_school_id(principal), "s": str(s.id), "k": body.kind, "sub": body.submitted_on, "r": (body.reason or "").strip() or None,
        "nd": body.notice_days, "lwd": body.last_working_day, "c": json.dumps(clearance), "by": principal.user_id})).scalar_one()
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="staff.exit",
                       entity_type="staff", entity_id=str(s.id), summary=f"{KINDS[body.kind]} of {_name(s)}, last working day {body.last_working_day}")
    # Sheet round 9, BUG-126: the employee is told on their portal (a termination
    # recorded against "abcd" reached nobody).
    title, msg = exit_notice("recorded", body.kind, body.last_working_day)
    await notify_staff(db, school_id=active_school_id(principal), staff_id=s.id, kind=KIND_EMPLOYMENT, title=title, body=msg,
                       reference_id=eid, exclude=principal.user_id)
    return _exit_out(await _exit(db, eid))


@router.patch("/exits/{exit_id}")
async def update_exit(exit_id: str, body: ExitPatch, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    r = await _exit(db, exit_id)
    if r.status in ("withdrawn", "completed"):
        raise ValidationError(f"This leaving is {r.status}")
    sets, p = [], {"id": exit_id}
    if body.status:
        if body.status == "accepted" and r.status != "submitted":
            raise ValidationError("Only a submitted leaving can be accepted")
        sets += ["status = :st", "decided_by = :by", "decided_on = :on"]
        p.update({"st": body.status, "by": principal.user_id, "on": date_cls.today()})
    if body.last_working_day:
        if body.last_working_day < r.submitted_on:
            raise ValidationError("The last working day is before the date it was submitted")
        sets.append("last_working_day = :lwd")
        p["lwd"] = body.last_working_day
    if body.notice_days is not None:
        sets.append("notice_days = :nd")
        p["nd"] = body.notice_days
    if body.notes is not None:
        sets.append("notes = :notes")
        p["notes"] = body.notes.strip() or None
    if not sets:
        raise ValidationError("Nothing to change")
    await db.execute(text(f"UPDATE staff_exits SET {', '.join(sets)}, updated_at = now() WHERE id = CAST(:id AS uuid)"), p)
    if body.status in ("accepted", "withdrawn") and body.status != r.status:
        # Sheet round 9, BUG-126: accepted or withdrawn reaches the employee too.
        title, msg = exit_notice(body.status, r.kind, body.last_working_day or r.last_working_day)
        await notify_staff(db, school_id=active_school_id(principal), staff_id=r.staff_id, kind=KIND_EMPLOYMENT, title=title, body=msg,
                           reference_id=exit_id, exclude=principal.user_id)
    return _exit_out(await _exit(db, exit_id))


@router.patch("/exits/{exit_id}/clearance")
async def update_clearance(exit_id: str, body: ClearanceIn, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    r = await _exit(db, exit_id)
    if r.status in ("withdrawn", "completed"):
        raise ValidationError(f"This leaving is {r.status}")
    by_key = {i.get("key"): i for i in body.items if isinstance(i, dict)}
    items = []
    for c in r.clearance or []:
        new = by_key.get(c["key"], {})
        done = bool(new.get("done", c.get("done")))
        items.append({**c, "done": done, "notes": (str(new.get("notes", c.get("notes")) or "").strip() or None)[:300] if (new.get("notes", c.get("notes"))) else None,
                      "done_on": (c.get("done_on") or date_cls.today().isoformat()) if done else None})
    await db.execute(text("UPDATE staff_exits SET clearance = CAST(:c AS jsonb), updated_at = now() WHERE id = CAST(:id AS uuid)"),
                     {"c": json.dumps(items), "id": exit_id})
    return _exit_out(await _exit(db, exit_id))


def _years(joined: date_cls | None, until: date_cls) -> tuple[int, int]:
    """Completed years of service, and leftover months."""
    if not joined or joined > until:
        return 0, 0
    months = (until.year - joined.year) * 12 + (until.month - joined.month) - (1 if until.day < joined.day else 0)
    return months // 12, months % 12


def _date(v: Any) -> date_cls | None:
    try:
        return date_cls.fromisoformat(str(v)[:10]) if v else None
    except ValueError:
        return None


@router.get("/exits/{exit_id}/settlement")
async def suggest_settlement(exit_id: str, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """What the full and final settlement would be, line by line with its basis; and
    what was saved, if it has been."""
    r = await _exit(db, exit_id)
    s = await _staff(db, r.staff_id)
    payroll = (s.profile or {}).get("payroll") or {}
    comp = payroll.get("components") if isinstance(payroll.get("components"), dict) else {}
    basic = _n(comp.get("basic")) or _n(payroll.get("basicSalary"))
    da = _n(comp.get("da"))
    gross = basic + da + _n(comp.get("hra")) + _n(comp.get("otherAllowances"))
    lwd = r.last_working_day
    lines: list[dict] = []
    month = lwd.strftime("%Y-%m")
    has_slip = (await db.execute(text("SELECT 1 FROM payslips WHERE staff_id = CAST(:s AS uuid) AND month = :m"), {"s": r.staff_id, "m": month})).first()
    if not has_slip and gross:
        days = monthrange(lwd.year, lwd.month)[1]
        lines.append({"key": "last_salary", "label": f"Salary for {lwd.strftime('%B %Y')}", "kind": "payable",
                      "amount": round(gross * lwd.day / days), "basis": f"{lwd.day} of {days} days at Rs {gross:,.0f} a month"})
    pending = (await db.execute(text(
        "SELECT month, net FROM payslips WHERE staff_id = CAST(:s AS uuid) AND status <> 'paid' ORDER BY month"), {"s": r.staff_id})).all()
    if pending:
        lines.append({"key": "pending_salary", "label": "Salary generated and not yet paid", "kind": "payable",
                      "amount": round(sum(_n(p.net) for p in pending)), "basis": ", ".join(p.month for p in pending)})
    taken = (await db.execute(text(
        "SELECT COALESCE(SUM(days),0) FROM leave_requests WHERE staff_id = CAST(:s AS uuid) AND status = 'approved' "
        "AND leave_type <> 'unpaid' AND EXTRACT(YEAR FROM from_date) = :y"), {"s": r.staff_id, "y": lwd.year})).scalar_one()
    balance = max(0, ANNUAL_LEAVE_ALLOTMENT - int(taken or 0))
    if balance and (basic + da) and r.kind != "termination":
        lines.append({"key": "leave_encashment", "label": "Leave encashment", "kind": "payable",
                      "amount": round(balance * (basic + da) / 30), "basis": f"{balance} days left of {ANNUAL_LEAVE_ALLOTMENT} at (basic + DA) / 30"})
    joined = _date((s.profile or {}).get("joiningDate"))
    years, months = _years(joined, lwd)
    counted = years + (1 if months >= 6 else 0)
    if (basic + da) and ((years >= 5) or (r.kind == "death" and counted)):
        g = min(GRATUITY_CAP, round(15 / 26 * (basic + da) * counted))
        lines.append({"key": "gratuity", "label": "Gratuity", "kind": "payable", "amount": g,
                      "basis": f"15/26 x Rs {basic + da:,.0f} (basic + DA) x {counted} years ({years} years {months} months of service)"})
    served = (lwd - r.submitted_on).days
    short = max(0, r.notice_days - served)
    if short and gross and r.kind == "resignation":
        lines.append({"key": "notice_recovery", "label": "Notice not served", "kind": "recoverable", "amount": round(short * gross / 30),
                      "basis": f"{short} of {r.notice_days} days' notice not served, at gross / 30"})
    loans = (await db.execute(text(
        "SELECT COALESCE(SUM(amount),0), COUNT(*) FROM staff_loans WHERE staff_id = CAST(:s AS uuid) AND status = 'approved'"), {"s": r.staff_id})).one()
    if loans[1]:
        lines.append({"key": "loans", "label": "Staff loans to recover", "kind": "recoverable", "amount": round(_n(loans[0])),
                      "basis": f"{loans[1]} approved loan(s); reduce by what has already been repaid"})
    pay = sum(x["amount"] for x in lines if x["kind"] == "payable")
    rec = sum(x["amount"] for x in lines if x["kind"] == "recoverable")
    return {
        "suggested": {"lines": lines, "payable": pay, "recoverable": rec, "net": pay - rec},
        "saved": r.settlement or None,
        "service": {"joined": joined.isoformat() if joined else None, "years": years, "months": months},
    }


@router.patch("/exits/{exit_id}/settlement")
async def save_settlement(exit_id: str, body: SettlementIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    r = await _exit(db, exit_id)
    if r.status in ("withdrawn", "completed"):
        raise ValidationError(f"This leaving is {r.status}")
    lines = [ln.model_dump() for ln in body.lines]
    pay = round(sum(x["amount"] for x in lines if x["kind"] == "payable"), 2)
    rec = round(sum(x["amount"] for x in lines if x["kind"] == "recoverable"), 2)
    doc = {"lines": lines, "payable": pay, "recoverable": rec, "net": round(pay - rec, 2), "saved_on": date_cls.today().isoformat()}
    await db.execute(text("UPDATE staff_exits SET settlement = CAST(:d AS jsonb), updated_at = now() WHERE id = CAST(:id AS uuid)"),
                     {"d": json.dumps(doc), "id": exit_id})
    return _exit_out(await _exit(db, exit_id))


@router.post("/exits/{exit_id}/complete")
async def complete_exit(exit_id: str, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """The employee has left: inactive from their last working day, their login to this
    school suspended (not deleted: their records and payslips stay)."""
    r = await _exit(db, exit_id)
    if r.status != "accepted":
        raise ValidationError("Accept the leaving first")
    left = [c["label"] for c in r.clearance or [] if not c.get("done")]
    if left:
        raise ValidationError(f"Clearance is not finished: {', '.join(left[:3])}{'…' if len(left) > 3 else ''}")
    if not (r.settlement or {}).get("lines") and (r.settlement or {}).get("net") is None:
        raise ValidationError("Save the full and final settlement first")
    s = await _staff(db, r.staff_id)
    # Sheet round 9, BUG-126: sent before the login is suspended below, so it is
    # on their bell (and e-mail/SMS where the school has them) as they leave.
    title, msg = exit_notice("completed", r.kind, r.last_working_day)
    await notify_staff(db, school_id=active_school_id(principal), staff_id=s.id, kind=KIND_EMPLOYMENT, title=title, body=msg,
                       reference_id=exit_id, exclude=principal.user_id)
    prof = dict(s.profile or {})
    prof["leaving"] = {"date": r.last_working_day.isoformat(), "kind": r.kind, "reason": r.reason, "exit_id": r.id}
    s.profile = prof
    s.status = "inactive"
    await db.flush()
    suspended = 0
    if s.user_id:
        res = await db.execute(text(
            "UPDATE memberships SET status = 'suspended', updated_at = now() WHERE user_id = :u AND school_id = CAST(:sch AS uuid) AND status = 'active'"
        ), {"u": s.user_id, "sch": active_school_id(principal)})
        suspended = res.rowcount or 0
    await db.execute(text("UPDATE staff_exits SET status = 'completed', completed_on = :d, updated_at = now() WHERE id = CAST(:id AS uuid)"),
                     {"d": date_cls.today(), "id": exit_id})
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="staff.exit_complete",
                       entity_type="staff", entity_id=str(s.id),
                       summary=f"{_name(s)} left on {r.last_working_day} ({KINDS.get(r.kind, r.kind)}); login {'suspended' if suspended else 'none'}")
    return {**_exit_out(await _exit(db, exit_id)), "login_suspended": bool(suspended)}
