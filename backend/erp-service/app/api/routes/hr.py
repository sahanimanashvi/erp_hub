"""HR & Payroll — staff leave applications, payroll runs, and the per-staff
summary (attendance %, leave balance, payroll status, net pay) that powers the
HR & Payroll table.

Leave balance is derived: a flat annual allotment minus approved leave days in
the same calendar year. Payroll amounts are computed from each staff member's
``profile.payroll.basicSalary`` at run time.
"""

from __future__ import annotations

import uuid
from calendar import monthrange
from datetime import date as date_cls
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.notify import notify_users
from skolar_common.rbac import Permission, Principal, Role
from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.self_link import resolve_my_staff
from app.api.serialize import orm_to_dict as _ser
from app.models import AcademicYear, AttendanceRecord, LeaveRequest, PayrollRun, Payslip, SchoolSetting, Staff
from app.payroll_engine import SlipInput, compute, merged_rules, preview, statutory_on
from app.staff_notices import notify_salary_paid
from app.school_clock import day_text, school_now
from app.school_hours import first_day_problem, school_hours
from app.repositories import (
    LeaveRequestRepository,
    PayrollRunRepository,
    PayslipRepository,
)
from app.schemas import (
    LeaveApply,
    LeaveBalanceOut,
    LeaveCreate,
    LeaveDecision,
    LeaveOut,
    PayrollRunCreate,
    PayrollRunOut,
    PayslipOut,
    PayslipPayIn,
    PayslipPayOut,
    StaffHrRow,
    StaffHrSummary,
)

router = APIRouter(prefix="/api/erp/hr", tags=["hr"])

_view = require(Permission.HR_READ)
_edit = require(Permission.STAFF_WRITE)

# Flat annual leave allotment (days) used to derive the remaining balance.
ANNUAL_LEAVE_ALLOTMENT = 24
# Payroll component rates applied to the basic salary at run time.
ALLOWANCE_RATE = 0.40   # HRA + DA
DEDUCTION_RATE = 0.12   # PF + professional tax


def _month_bounds(month: str) -> tuple[date_cls, date_cls]:
    year, mon = int(month[:4]), int(month[5:7])
    last = monthrange(year, mon)[1]
    return date_cls(year, mon, 1), date_cls(year, mon, last)


def _current_month() -> str:
    return date_cls.today().strftime("%Y-%m")


def _basic_salary(staff: Staff) -> float:
    payroll = (staff.profile or {}).get("payroll") or {}
    raw = payroll.get("basicSalary")
    try:
        return round(float(raw), 2) if raw not in (None, "") else 0.0
    except (TypeError, ValueError):
        return 0.0


def _num(raw) -> float:
    try:
        return round(float(raw), 2) if raw not in (None, "") else 0.0
    except (TypeError, ValueError):
        return 0.0


def _pay_components(staff: Staff) -> tuple[float, float, float]:
    """(basic, allowances, deductions) for one staff member's payslip.

    Assign Salary Structure writes the head-wise figures onto
    ``profile.payroll.components`` (basic / hra / da / otherAllowances /
    deductions). When they are there the payslip is built from THEM, so a
    payslip always reconciles against the structure the principal assigned.
    Staff with only a basic salary and no structure keep the old flat rates.
    """
    payroll = (staff.profile or {}).get("payroll") or {}
    comp = payroll.get("components")
    if isinstance(comp, dict) and comp:
        basic = _num(comp.get("basic")) or _basic_salary(staff)
        allowances = _num(comp.get("hra")) + _num(comp.get("da")) + _num(comp.get("otherAllowances"))
        return basic, round(allowances, 2), _num(comp.get("deductions"))
    basic = _basic_salary(staff)
    return basic, round(basic * ALLOWANCE_RATE, 2), round(basic * DEDUCTION_RATE, 2)


# ---------------------------------------------------------------------------
# Leave
# ---------------------------------------------------------------------------
async def _setting(db: AsyncSession, key: str) -> dict:
    """One school settings document, or {} when the school never saved it."""
    row = (await db.execute(
        select(SchoolSetting).where(SchoolSetting.key == key)
    )).scalar_one_or_none()
    return (row.value if row and isinstance(row.value, dict) else {}) or {}


# The built-in types every leave screen falls back to when the school never saved
# its own (packages/shared-api DEFAULT_LEAVE_TYPES): the balance has to be read
# against the same list the screens show.
DEFAULT_LEAVE_TYPES: list[dict] = [
    {"code": "casual", "name": "Casual Leave", "paid": True, "default_days": 6, "enabled": True},
    {"code": "sick", "name": "Sick Leave", "paid": True, "default_days": 6, "enabled": True},
    {"code": "earned", "name": "Earned Leave", "paid": True, "default_days": 10, "enabled": True},
    {"code": "unpaid", "name": "Unpaid Leave", "paid": False, "default_days": 20, "enabled": True},
]


def _assigned_days(per_staff: dict, tdef: dict) -> int:
    """Leave Assign's count for this type (keyed by display name), else the type's default."""
    raw = per_staff.get(tdef.get("name"))
    try:
        return int(raw) if raw not in (None, "") else int(tdef.get("default_days") or 0)
    except (TypeError, ValueError):
        return int(tdef.get("default_days") or 0)


def balance_rows(types: list[dict], per_staff: dict, requests: list) -> list[dict]:
    """Per enabled leave type: assigned, taken (approved), pending, used, balance.

    ``requests`` are this employee's requests in the year (objects with
    leave_type / status / days). Unpaid types get a balance too: the count Leave
    Assign gave them is still the count (sheet round 9, BUG-93), though the
    server does not refuse unpaid leave past it."""
    out: list[dict] = []
    for t in types:
        if t.get("enabled") is False or not t.get("code"):
            continue
        mine = [r for r in requests if r.leave_type == t["code"]]
        taken = sum(int(r.days or 0) for r in mine if r.status == "approved")
        pending = sum(int(r.days or 0) for r in mine if r.status == "pending")
        assigned = _assigned_days(per_staff, t)
        out.append({
            "code": t["code"], "name": t.get("name") or t["code"], "paid": t.get("paid") is not False,
            "assigned": assigned, "taken": taken, "pending": pending,
            "used": taken + pending, "balance": assigned - taken - pending,
        })
    return out


async def _balances(db: AsyncSession, staff_ids: list[str] | None, year: int) -> dict[str, list[dict]]:
    """Leave balances per employee for one calendar year: the numbers _check_leave
    refuses against, for the screens that show them (sheet round 9, BUG-91/95).

    ``staff_ids`` None = everyone with an allotment or a request this year."""
    types = (await _setting(db, "leave_types")).get("types") or DEFAULT_LEAVE_TYPES
    allot = (await _setting(db, "leave_allotments")).get("allotments") or {}
    # Rejected requests count for nothing (balance_rows sums approved and
    # pending) but still name an employee whose request is on screen.
    q = select(LeaveRequest).where(
        LeaveRequest.from_date >= date_cls(year, 1, 1),
        LeaveRequest.from_date <= date_cls(year, 12, 31),
    )
    if staff_ids is not None:
        try:
            staff_ids = [str(uuid.UUID(str(i))) for i in staff_ids]
        except ValueError:
            raise AppError("staff_id must be an employee id.") from None
        q = q.where(LeaveRequest.staff_id.in_([uuid.UUID(i) for i in staff_ids]))
    by_staff: dict[str, list] = {}
    for r in (await db.execute(q)).scalars():
        by_staff.setdefault(str(r.staff_id), []).append(r)
    ids = staff_ids if staff_ids is not None else sorted(set(by_staff) | set(allot))
    return {sid: balance_rows(types, allot.get(sid) or {}, by_staff.get(sid, [])) for sid in ids}


async def _check_leave(
    db: AsyncSession,
    *,
    staff_id: str,
    leave_type: str | None,
    from_date: date_cls,
    to_date: date_cls,
) -> None:
    """Refuse a leave request that overlaps an existing one or exceeds the balance.

    Both checks belong on the server: the Add Leave and Apply Leave screens post
    straight here, and until now a request for 40 days against a 6-day allocation
    was stored happily and only showed up as a negative balance afterwards.

    The allocation is whatever Leave Assign saved for this employee
    (``leave_allotments``), falling back to the type's school-wide default from
    ``leave_types``. Unpaid types are not capped — that is the point of them.
    """
    days = (to_date - from_date).days + 1

    # --- overlap: any non-rejected request touching the same dates ---
    clash = (await db.execute(
        select(LeaveRequest).where(
            LeaveRequest.staff_id == staff_id,
            LeaveRequest.status != "rejected",
            LeaveRequest.from_date <= to_date,
            LeaveRequest.to_date >= from_date,
        ).limit(1)
    )).scalar_one_or_none()
    if clash is not None:
        raise ConflictError(
            f"This overlaps leave already applied for "
            f"{day_text(clash.from_date)} to {day_text(clash.to_date)} "
            f"({clash.status}). Pick different dates."
        )

    if not leave_type:
        return

    types = (await _setting(db, "leave_types")).get("types") or []
    tdef = next((t for t in types if t.get("code") == leave_type), None)
    # An unknown type has no configured allocation, and unpaid leave is uncapped.
    if tdef is None or tdef.get("paid") is False:
        return

    allot = (await _setting(db, "leave_allotments")).get("allotments") or {}
    per_staff = allot.get(str(staff_id)) or {}
    # Leave Assign keys its counts by the type's display name.
    raw = per_staff.get(tdef.get("name"))
    try:
        assigned = int(raw) if raw not in (None, "") else int(tdef.get("default_days") or 0)
    except (TypeError, ValueError):
        assigned = int(tdef.get("default_days") or 0)
    if assigned <= 0:
        return

    used = (await db.execute(
        select(func.coalesce(func.sum(LeaveRequest.days), 0)).where(
            LeaveRequest.staff_id == staff_id,
            LeaveRequest.leave_type == leave_type,
            LeaveRequest.status != "rejected",
            LeaveRequest.from_date >= date_cls(from_date.year, 1, 1),
            LeaveRequest.from_date <= date_cls(from_date.year, 12, 31),
        )
    )).scalar() or 0
    remaining = assigned - int(used)
    if days > remaining:
        raise AppError(
            f"{tdef.get('name') or 'This leave'} balance is {max(remaining, 0)} "
            f"day(s) — {days} requested. Reduce the dates or apply for unpaid leave."
        )


def backdated_floor(session_start: date_cls | None, today: date_cls) -> date_cls:
    """The earliest from-date the office may record past leave for (sheet round 10, BUG-98).

    The start of the current session, so a correction stays inside the year
    being run, its attendance and its payroll; a school with no current session
    dated (or one dated in the future) gets the start of this calendar year,
    the year leave balances are counted in."""
    if session_start is not None and session_start <= today:
        return session_start
    return date_cls(today.year, 1, 1)


async def _current_session_start(db: AsyncSession) -> date_cls | None:
    return (await db.execute(
        select(AcademicYear.start_date).where(AcademicYear.is_current.is_(True)).limit(1)
    )).scalar_one_or_none()


@router.post("/leave", response_model=LeaveOut, status_code=status.HTTP_201_CREATED)
async def create_leave(
    body: LeaveCreate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> LeaveOut:
    if body.to_date < body.from_date:
        raise HTTPException(status_code=400, detail="to_date cannot be before from_date")
    # No past dates on any leave form, the office's included (sheet round 9,
    # BUG-98), unless the office ticks "Record past leave" (round 10): HR still
    # has to record a sick day after the fact. Only this route reads the flag,
    # and it already requires STAFF_WRITE (the office / principal adding leave
    # for an employee); the self-service routes have no such field, so a
    # teacher's or parent's request still refuses a past day exactly as before.
    # Today stays open all day here; the school-day cut-off is for the
    # applicant's own request.
    today = school_now().date()
    if body.from_date < today:
        if not body.backdated:
            raise AppError("Leave cannot start on a past date. Pick today or a later date, "
                           "or tick Record past leave to record leave already taken.")
        floor = backdated_floor(await _current_session_start(db), today)
        if body.from_date < floor:
            raise AppError(f"Past leave can be recorded back to {day_text(floor)}, "
                           "the start of the current session. Pick a later from date.")
    await _check_leave(
        db, staff_id=body.staff_id, leave_type=body.leave_type,
        from_date=body.from_date, to_date=body.to_date,
    )
    days = (body.to_date - body.from_date).days + 1
    row = await LeaveRequestRepository(db).create(
        school_id=active_school_id(principal),
        staff_id=body.staff_id,
        leave_type=body.leave_type,
        from_date=body.from_date,
        to_date=body.to_date,
        days=days,
        reason=body.reason,
        status="pending",
    )
    return LeaveOut.model_validate(_ser(row))


async def _my_staff(principal: Principal, db: AsyncSession, *, provision: bool = False) -> Staff | None:
    """Resolve the logged-in user to their own Staff record (self-service)."""
    return await resolve_my_staff(db, principal, provision=provision)


@router.get("/leave/mine", response_model=list[LeaveOut])
async def my_leave(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[LeaveOut]:
    """The logged-in employee's OWN leave requests (self-service)."""
    staff = await _my_staff(principal, db, provision=True)
    if staff is None:
        return []
    rows = list((await db.execute(
        select(LeaveRequest).where(LeaveRequest.staff_id == staff.id).order_by(LeaveRequest.created_at.desc())
    )).scalars())
    return [LeaveOut.model_validate(_ser(r)) for r in rows]


@router.post("/leave/mine", response_model=LeaveOut, status_code=status.HTTP_201_CREATED)
async def apply_my_leave(
    body: LeaveApply,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> LeaveOut:
    """Apply for your OWN leave — no HR permission needed, staff_id from the token."""
    staff = await _my_staff(principal, db, provision=True)
    if staff is None:
        raise ForbiddenError("Your login isn't linked to a staff record.")
    if body.to_date < body.from_date:
        raise HTTPException(status_code=400, detail="to_date cannot be before from_date")
    # Leave is asked for ahead: not from a past day, and from today only while
    # today's school day is still running (Teacher TEST 2 BUG-016). HR's own
    # Add Leave (POST /leave) still records leave after the fact.
    why = first_day_problem(body.from_date, school_now(), await school_hours(db))
    if why:
        raise AppError(why)
    await _check_leave(
        db, staff_id=str(staff.id), leave_type=body.leave_type,
        from_date=body.from_date, to_date=body.to_date,
    )
    days = (body.to_date - body.from_date).days + 1
    row = await LeaveRequestRepository(db).create(
        school_id=active_school_id(principal),
        staff_id=staff.id,
        leave_type=body.leave_type,
        from_date=body.from_date,
        to_date=body.to_date,
        days=days,
        reason=body.reason,
        status="pending",
    )
    return LeaveOut.model_validate(_ser(row))


@router.get("/leave/mine/balance", response_model=list[LeaveBalanceOut])
async def my_leave_balance(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[LeaveBalanceOut]:
    """The caller's own leave balance this year, per type, from Leave Assign.

    leave_allotments is an HR-only document, so the staff portal showed the
    school-wide default and a count set on Leave Assign never reached the
    teacher (sheet round 9, BUG-95). This answers for the caller alone."""
    staff = await _my_staff(principal, db, provision=True)
    if staff is None:
        return []
    sid = str(staff.id)
    rows = (await _balances(db, [sid], school_now().year)).get(sid, [])
    return [LeaveBalanceOut(**r) for r in rows]


@router.get("/leave/balances", response_model=dict[str, list[LeaveBalanceOut]])
async def leave_balances(
    staff_id: list[str] | None = Query(None),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict[str, list[LeaveBalanceOut]]:
    """Every employee's leave balance this year (or the given staff_id's), so the
    approval screens show taken and remaining next to each request (BUG-91)."""
    got = await _balances(db, staff_id or None, school_now().year)
    return {sid: [LeaveBalanceOut(**r) for r in rows] for sid, rows in got.items()}


@router.get("/leave", response_model=list[LeaveOut])
async def list_leave(
    status_filter: str | None = Query(None, alias="status", pattern=r"^(pending|approved|rejected)$"),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[LeaveOut]:
    q = select(LeaveRequest).order_by(LeaveRequest.created_at.desc())
    if status_filter:
        q = q.where(LeaveRequest.status == status_filter)
    rows = list((await db.execute(q)).scalars())
    return [LeaveOut.model_validate(_ser(r)) for r in rows]


def leave_decision_text(status: str, type_name: str, from_date: date_cls, to_date: date_cls) -> tuple[str, str]:
    """(title, body) of the bell notice an employee gets when their leave is decided."""
    span = day_text(from_date) if from_date == to_date else f"{day_text(from_date)} to {day_text(to_date)}"
    if status == "approved":
        return f"{type_name} approved", f"Your {type_name.lower()} for {span} has been approved."
    if status == "rejected":
        return f"{type_name} not approved", f"Your {type_name.lower()} for {span} was not approved. Please contact the office."
    return f"{type_name} updated", f"Your request for {span} is now '{status}'."


async def _notify_leave_decision(db: AsyncSession, principal: Principal, row: LeaveRequest) -> None:
    """Ring the employee's bell when the office decides their leave: approving one
    showed only on the principal's screen (sheet round 9, BUG-89). notify_users
    never raises, so an unreachable login never costs the office its decision."""
    staff = (await db.execute(select(Staff).where(Staff.id == row.staff_id))).scalar_one_or_none()
    if staff is None or staff.user_id is None:
        return
    types = (await _setting(db, "leave_types")).get("types") or DEFAULT_LEAVE_TYPES
    name = next((t.get("name") for t in types if t.get("code") == row.leave_type), None) or "Leave"
    title, body = leave_decision_text(row.status, name, row.from_date, row.to_date)
    await notify_users(
        db, school_id=row.school_id, user_ids=[staff.user_id], kind="leave",
        title=title, body=body, reference_id=row.id, exclude=principal.user_id,
    )


@router.patch("/leave/{leave_id}", response_model=LeaveOut)
async def decide_leave(
    leave_id: str,
    body: LeaveDecision,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> LeaveOut:
    repo = LeaveRequestRepository(db)
    row = await repo.get(leave_id)
    if row is None:
        raise NotFoundError("Leave request not found")
    # Nobody decides their own leave. The HR office could record leave for
    # themselves (back-dated, with Record past leave) and approve it, which
    # turns days marked absent into paid leave on their payslip (_lop_days).
    # A small school's principal may: there is nobody above them to ask.
    if principal.role not in (Role.PRINCIPAL, Role.SUPERADMIN):
        mine = await _my_staff(principal, db)
        if mine is not None and str(mine.id) == str(row.staff_id):
            raise ForbiddenError("You cannot decide your own leave. Ask the principal or another member of the office.")
    before = row.status
    await repo.update(
        row,
        status=body.status,
        decided_by=principal.user_id,
        decided_at=datetime.now(timezone.utc),
    )
    if body.status != before:
        await record_audit(db, school_id=row.school_id, actor_user_id=principal.user_id, action=f"leave.{body.status}",
                           entity_type="leave_request", entity_id=row.id,
                           summary=f"{row.leave_type} leave {row.from_date} to {row.to_date}: {before} -> {body.status}")
        await _notify_leave_decision(db, principal, row)
    return LeaveOut.model_validate(_ser(row))


@router.delete("/leave/{leave_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_leave(
    leave_id: str,
    _: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    repo = LeaveRequestRepository(db)
    row = await repo.get(leave_id)
    if row is None:
        raise NotFoundError("Leave request not found")
    await repo.delete(row)


# ---------------------------------------------------------------------------
# Payroll
# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# Payroll under the school's rules: unpaid days, the engine's inputs, arrears
# ---------------------------------------------------------------------------
async def _lop_days(db: AsyncSession, staff_ids: list, month: str) -> dict[str, dict]:
    """Per employee for a month: days marked absent, days on approved leave (paid,
    and unpaid), and the days not paid for: absences not covered by approved paid
    leave, plus approved unpaid leave. Staff attendance comes from Mark > Employee
    Attendance and the biometric devices that feed it."""
    start, end = _month_bounds(month)
    out: dict[str, dict] = {str(i): {"absent": 0, "paid_leave": 0, "unpaid_leave": 0, "lop": 0} for i in staff_ids}
    if not staff_ids:
        return out
    absent: dict[str, set] = {}
    for r in (await db.execute(
        select(AttendanceRecord.person_id, AttendanceRecord.date).where(
            AttendanceRecord.person_type == "staff", AttendanceRecord.status == "absent",
            AttendanceRecord.date >= start, AttendanceRecord.date <= end, AttendanceRecord.person_id.in_(staff_ids),
        )
    )).all():
        absent.setdefault(str(r.person_id), set()).add(r.date)
    paid: dict[str, set] = {}
    unpaid: dict[str, set] = {}
    for lv in (await db.execute(
        select(LeaveRequest).where(
            LeaveRequest.status == "approved", LeaveRequest.from_date <= end, LeaveRequest.to_date >= start,
            LeaveRequest.staff_id.in_(staff_ids),
        )
    )).scalars():
        d = max(lv.from_date, start)
        bucket = unpaid if lv.leave_type == "unpaid" else paid
        while d <= min(lv.to_date, end):
            bucket.setdefault(str(lv.staff_id), set()).add(d)
            d = date_cls.fromordinal(d.toordinal() + 1)
    for sid in out:
        a, p, u = absent.get(sid, set()), paid.get(sid, set()), unpaid.get(sid, set())
        out[sid] = {"absent": len(a), "paid_leave": len(p), "unpaid_leave": len(u), "lop": len((a - p) | u)}
    return out


async def _loan_emis(db: AsyncSession, staff_ids: list, month: str) -> dict[str, list[dict]]:
    """This month's loan instalment for each employee, per approved loan.

    Repayment is not a counter on the loan: it is the sum of the loan lines on
    the employee's payslips in OTHER months. So regenerating a month (which
    deletes and rewrites its payslips) can neither double-recover nor lose an
    instalment, and deleting a pending payslip puts its instalment back. A loan
    is recovered from the month it was approved in, one EMI at a time, the
    last instalment capped at what is still owed.
    """
    if not staff_ids:
        return {}
    _start, end = _month_bounds(month)
    rows = (await db.execute(text(
        "SELECT l.id::text AS id, l.staff_id::text AS s, l.amount, l.monthly_emi, l.reason, "
        "  COALESCE((SELECT SUM((x->>'amount')::numeric) FROM payslips p, jsonb_array_elements(p.lines) x "
        "            WHERE p.staff_id = l.staff_id AND p.month <> :m AND x->>'code' = 'loan' "
        "              AND x->>'loan_id' = l.id::text), 0) AS recovered "
        "FROM staff_loans l WHERE l.status IN ('approved', 'closed') AND l.approved_at <= :end "
        "AND l.staff_id = ANY(CAST(:ids AS uuid[])) ORDER BY l.approved_at, l.id"
    ), {"m": month, "end": end, "ids": [str(i) for i in staff_ids]})).all()
    out: dict[str, list[dict]] = {}
    for r in rows:
        owed = float(r.amount or 0) - float(r.recovered or 0)
        emi = round(min(float(r.monthly_emi or 0) or owed, owed), 2)
        if emi > 0:
            out.setdefault(r.s, []).append({
                "code": "loan", "loan_id": r.id, "kind": "deduction", "amount": emi,
                "label": f"Loan instalment{f' — {r.reason}' if r.reason else ''}",
            })
    return out


async def _settle_loans(db: AsyncSession, staff_ids: list) -> None:
    """Close loans whose instalments now cover them; reopen any that a
    regenerated or deleted payslip left short again."""
    if not staff_ids:
        return
    await db.execute(text(
        "UPDATE staff_loans l SET status = CASE WHEN rec.total >= l.amount THEN 'closed' ELSE 'approved' END, "
        "updated_at = now() FROM ("
        "  SELECT l2.id, COALESCE((SELECT SUM((x->>'amount')::numeric) FROM payslips p, jsonb_array_elements(p.lines) x "
        "     WHERE p.staff_id = l2.staff_id AND x->>'code' = 'loan' AND x->>'loan_id' = l2.id::text), 0) AS total "
        "  FROM staff_loans l2 WHERE l2.status IN ('approved', 'closed') AND l2.staff_id = ANY(CAST(:ids AS uuid[]))"
        ") rec WHERE rec.id = l.id"
    ), {"ids": [str(i) for i in staff_ids]})


async def _pending_arrears(db: AsyncSession, staff_ids: list, month: str) -> dict[str, dict]:
    """Arrears owed to each employee and not yet paid (or being paid in this very
    month, when it is regenerated), to add to this month's slip. Salary revisions
    with a past effective date create them (routes/salary_revisions.py)."""
    if not staff_ids:
        return {}
    rows = (await db.execute(text(
        "SELECT staff_id::text AS s, COALESCE(SUM(arrears_total),0) AS g, COALESCE(SUM(arrears_pf_wage),0) AS pf "
        "FROM salary_revisions WHERE arrears_total <> 0 AND undone_at IS NULL AND (arrears_paid_in IS NULL OR arrears_paid_in = :m) "
        "AND staff_id = ANY(CAST(:ids AS uuid[])) GROUP BY 1"
    ), {"m": month, "ids": [str(i) for i in staff_ids]})).all()
    return {r.s: {"gross": float(r.g), "pf_wage": float(r.pf)} for r in rows}


def _slip_input(s: Staff, start: date_cls, end: date_cls, lop_days: float, arrears: dict | None) -> SlipInput:
    payroll = (s.profile or {}).get("payroll") or {}
    comp = payroll.get("components") if isinstance(payroll.get("components"), dict) else None
    st = payroll.get("statutory") if isinstance(payroll.get("statutory"), dict) else {}
    if comp:
        basic = _num(comp.get("basic")) or _basic_salary(s)
        hra, da, other, other_ded = _num(comp.get("hra")), _num(comp.get("da")), _num(comp.get("otherAllowances")), _num(comp.get("deductions"))
    else:
        # No structure assigned: the basic, with the same allowance share as before.
        basic = _basic_salary(s)
        hra, da, other, other_ded = 0.0, 0.0, round(basic * ALLOWANCE_RATE, 2), 0.0
    flag = lambda k: st.get(k) is not False  # noqa: E731 - each applies unless switched off for this employee
    return SlipInput(
        basic=basic, hra=hra, da=da, other=other, other_deductions=other_ded,
        days_in_month=(end - start).days + 1, lop_days=lop_days, month=start.month,
        arrears=float((arrears or {}).get("gross") or 0), arrears_pf_wage=float((arrears or {}).get("pf_wage") or 0),
        pf_applicable=flag("pf"), esi_applicable=flag("esi"), pt_applicable=flag("pt"), tds_applicable=flag("tds"),
        regime=str(st.get("regime") or ""), declared_80c=_num(st.get("declared_80c")), declared_other=_num(st.get("declared_other")),
    )


class PayrollPreviewIn(BaseModel):
    """Salary figures as Assign Salary Structure holds them, before saving."""

    basic: float = Field(default=0, ge=0, le=10_000_000)
    hra: float = Field(default=0, ge=0, le=10_000_000)
    da: float = Field(default=0, ge=0, le=10_000_000)
    other_allowances: float = Field(default=0, ge=0, le=10_000_000)
    deductions: float = Field(default=0, ge=0, le=10_000_000)
    # One employee: their own PF / ESI / PT / TDS switches and tax regime apply.
    staff_id: str | None = None
    month: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}$")


@router.post("/payroll/preview")
async def preview_structure_pay(
    body: PayrollPreviewIn,
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """What these figures come to on a payslip under the school's Payroll Rules
    (PF, ESI, professional tax, TDS), before attendance. Nothing is saved.

    Assign Salary Structure showed only gross minus the structure's own
    deductions, so the rules looked like they did nothing (sheet round 9,
    BUG-85); this is the same arithmetic the payroll run uses."""
    rules = merged_rules(await _setting(db, "payroll_rules"))
    statutory: dict = {}
    if body.staff_id:
        try:
            sid = uuid.UUID(str(body.staff_id))
        except ValueError as exc:
            raise NotFoundError("No such employee") from exc
        staff = (await db.execute(select(Staff).where(Staff.id == sid))).scalar_one_or_none()
        if staff is None:
            raise NotFoundError("No such employee")
        st = ((staff.profile or {}).get("payroll") or {}).get("statutory")
        statutory = st if isinstance(st, dict) else {}
    month = body.month or _current_month()
    start, end = _month_bounds(month)
    comps = {"basic": body.basic, "hra": body.hra, "da": body.da,
             "otherAllowances": body.other_allowances, "deductions": body.deductions}
    out = preview(comps, statutory, rules, month=start.month, days_in_month=(end - start).days + 1)
    return {"month": month, **out}


async def _build_slips(db: AsyncSession, staff: list, month: str) -> tuple[list[dict], dict]:
    """Each employee's payslip for a month, as figures, written nowhere.

    The payroll run stores these; the payroll preview (Create Salary Payment,
    sheet round 9 BUG-103) shows them before Submit. One function for both, so
    the preview is the payslip, not a second calculation that could drift.
    Returns the slips and the school's merged payroll rules.
    """
    slips: list[dict] = []
    # Setup > Payroll Rules. A school that has switched none of it on keeps the
    # arithmetic it always had; one that has gets the head-by-head payslip.
    rules = merged_rules(await _setting(db, "payroll_rules"))
    arrears = await _pending_arrears(db, [s.id for s in staff], month)
    loans = await _loan_emis(db, [s.id for s in staff], month)
    if statutory_on(rules):
        lop = await _lop_days(db, [s.id for s in staff], month)
        start, end = _month_bounds(month)
        for s in staff:
            r = compute(_slip_input(s, start, end, lop.get(str(s.id), {}).get("lop", 0), arrears.get(str(s.id))), rules)
            emis = loans.get(str(s.id), [])
            emi_total = round(sum(x["amount"] for x in emis), 2)
            r["deductions"] = round(r["deductions"] + emi_total, 2)
            r["net"] = round(r["net"] - emi_total, 2)
            slips.append({
                "staff_id": s.id, "basic": r["basic"], "allowances": r["allowances"], "deductions": r["deductions"],
                "net": r["net"], "lines": [*r["lines"], *emis], "employer": {**r["employer"], **({"tds": r["tds"]} if r["tds"] else {})},
                "gross": r["gross"], "working_days": r["days"], "paid_days": r["paid_days"], "lop_days": r["lop_days"],
                "arrears": r["arrears"],
            })
    else:
        for s in staff:
            basic, allowances, deductions = _pay_components(s)
            # Arrears from a back-dated revision ride on the allowances here.
            owed = round(float((arrears.get(str(s.id)) or {}).get("gross") or 0), 2)
            allowances = round(allowances + owed, 2)
            emis = loans.get(str(s.id), [])
            deductions = round(deductions + sum(x["amount"] for x in emis), 2)
            net = round(basic + allowances - deductions, 2)
            slips.append(
                {"staff_id": s.id, "basic": basic, "allowances": allowances,
                 "deductions": deductions, "net": net, "arrears": owed, "lines": emis}
            )

    return slips, rules


@router.post("/payroll/runs", response_model=PayrollRunOut, status_code=status.HTTP_201_CREATED)
async def run_payroll(
    body: PayrollRunCreate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> PayrollRunOut:
    """Generate payslips for a month — every active staff member, or just one.

    Re-generating a salary that already exists is refused with 409 so the same
    month is never created twice; pass ``replace: true`` to regenerate from
    current salaries deliberately. Payslips already marked paid are never
    regenerated — money already released is not rewritten.

    Generating for EVERYONE tops the month up rather than refusing: the
    employees who already have a payslip are left exactly as they are and the
    rest are created, which is what "one employee first, then the whole school"
    needs. It is only a conflict when there is nobody left to generate for.
    The employees ticked on Create Employee Salary (``staff_ids``) are topped
    up the same way (Principal BUG-020).
    """
    out = await generate_payslips(db, principal, body)
    await db.commit()
    return out


def _ids(raw: list[str]) -> list[uuid.UUID]:
    try:
        return list(dict.fromkeys(uuid.UUID(str(i)) for i in raw))
    except ValueError:
        raise ValidationError("staff_ids must be employee ids.") from None


async def generate_payslips(db: AsyncSession, principal: Principal, body: PayrollRunCreate) -> PayrollRunOut:
    """The payroll run, without the commit. Salary Revisions regenerates an
    employee's pending payslips with it inside the revision's own transaction
    (Principal TEST 3 BUG-100), so a revision and its payslips save together."""
    school_id = active_school_id(principal)
    month = body.month or _current_month()
    picked = _ids(body.staff_ids) if body.staff_ids and not body.staff_id else None

    # Scope: one employee, the ticked ones, or every active staff member.
    q = select(Staff).where(Staff.status == "active")
    if body.staff_id:
        q = q.where(Staff.id == body.staff_id)
    elif picked is not None:
        q = q.where(Staff.id.in_(picked))
    staff = list((await db.execute(q)).scalars())
    if not staff:
        raise NotFoundError("No active employee matched — nothing to generate.")

    # Duplicate guard: what already exists for this month within the scope.
    existing_q = select(Payslip).where(Payslip.month == month)
    if body.staff_id:
        existing_q = existing_q.where(Payslip.staff_id == body.staff_id)
    elif picked is not None:
        existing_q = existing_q.where(Payslip.staff_id.in_(picked))
    existing = list((await db.execute(existing_q)).scalars())
    done_ids = {str(sl.staff_id) for sl in existing}
    already = 0
    if existing and not body.replace:
        if body.staff_id:
            raise ConflictError(
                f"Salary for {month} has already been generated for this employee. "
                "Delete the pending salary first, or regenerate deliberately."
            )
        remaining = [s for s in staff if str(s.id) not in done_ids]
        if not remaining:
            raise ConflictError(
                f"Salary for {month} has already been generated for all "
                f"{len(existing)} {'selected ' if picked is not None else ''}employee(s). Delete a pending salary first, "
                "or regenerate deliberately."
            )
        already = len(staff) - len(remaining)
        staff = remaining
    paid_ids = {sl.staff_id for sl in existing if sl.status == "paid"}
    if paid_ids and body.replace:
        raise ConflictError(
            f"{len(paid_ids)} payslip(s) for {month} are already paid and "
            "cannot be regenerated."
        )

    slips, _rules = await _build_slips(db, staff, month)

    # Upsert the run for this month.
    run = (await db.execute(
        select(PayrollRun).where(PayrollRun.month == month)
    )).scalar_one_or_none()
    if run is None:
        run = PayrollRun(school_id=school_id, month=month)
        db.add(run)
        await db.flush()
    run.status = "completed"
    run.run_by = principal.user_id

    # Replace only the payslips this run actually covers — the staff in scope,
    # which after the top-up above is the ones being generated now. Generating
    # one employee never wipes the rest of the month, and topping a month up
    # never rewrites the payslips that were already there.
    await db.execute(
        delete(Payslip).where(
            Payslip.month == month,
            Payslip.staff_id.in_([s.id for s in staff]),
        )
    )
    for sl in slips:
        db.add(Payslip(
            school_id=school_id, run_id=run.id, staff_id=sl["staff_id"], month=month,
            basic=sl["basic"], allowances=sl["allowances"], deductions=sl["deductions"],
            net=sl["net"], status="pending",
            lines=sl.get("lines", []), employer=sl.get("employer", {}), gross=sl.get("gross"),
            working_days=sl.get("working_days"), paid_days=sl.get("paid_days"),
            lop_days=sl.get("lop_days", 0), arrears=sl.get("arrears", 0),
        ))
    await db.flush()

    # Loans fully recovered by these payslips close; any left short reopen.
    await _settle_loans(db, [s.id for s in staff])

    # Arrears that went onto these payslips are paid in this month.
    with_arrears = [str(sl["staff_id"]) for sl in slips if sl.get("arrears")]
    if with_arrears:
        await db.execute(text(
            "UPDATE salary_revisions SET arrears_paid_in = :m, updated_at = now() WHERE arrears_total <> 0 AND undone_at IS NULL "
            "AND (arrears_paid_in IS NULL OR arrears_paid_in = :m) AND staff_id = ANY(CAST(:ids AS uuid[]))"
        ), {"m": month, "ids": with_arrears})

    # The run totals cover the whole month, not just this scope.
    month_slips = list((await db.execute(
        select(Payslip).where(Payslip.month == month)
    )).scalars())
    run.staff_count = len(month_slips)
    run.total_net = round(sum(float(sl.net) for sl in month_slips), 2)
    await db.flush()

    # Build the response BEFORE commit, and from plain values.
    #
    # get_tenant_db yields the session inside a transaction context, so commit()
    # closes it: any attribute read afterwards that SQLAlchemy decides to reload
    # — which the bulk DELETE above is enough to arrange — raises
    # InvalidRequestError("Can't operate on closed transaction"). The payslips
    # were written, so the caller saw a 500 for a run that had in fact happened.
    return PayrollRunOut(
        id=str(run.id), month=run.month, status=run.status,
        staff_count=run.staff_count, total_net=float(run.total_net or 0),
        notes=run.notes, created_at=run.created_at,
        generated=len(slips), already=already,
    )


RULE_NAMES = (("lop", "Loss of Pay"), ("pf", "EPF"), ("esi", "ESI"), ("pt", "Professional Tax"), ("tds", "TDS"))


def rules_active(rules: dict) -> list[str]:
    """The Payroll Rules switched on, by the names the office knows them by."""
    return [name for key, name in RULE_NAMES if (rules.get(key) or {}).get("enabled")]


def preview_breakdown(s: Staff, slip: dict, statutory: bool) -> dict:
    """One employee's slip as the Create Salary Payment preview shows it:
    earnings, deductions (structure, PF, ESI, PT, TDS, loan) and net, plus the
    days not paid for and what they cost. Read from the slip `_build_slips` made,
    so it is the payslip Submit would store (sheet round 9, BUG-103)."""
    if statutory:
        lines = list(slip.get("lines") or [])
        earn = [x for x in lines if x.get("kind") == "earning"]
        gross = float(slip.get("gross") or 0)
        payroll = (s.profile or {}).get("payroll") or {}
        comp = payroll.get("components") if isinstance(payroll.get("components"), dict) else None
        if comp:
            full = (_num(comp.get("basic")) or _basic_salary(s)) + _num(comp.get("hra")) + _num(comp.get("da")) + _num(comp.get("otherAllowances"))
        else:
            full = _basic_salary(s) * (1 + ALLOWANCE_RATE)
        # Only when days were docked: with none, per-head rounding is not "loss of pay".
        lop_amount = max(0, round(full - (gross - float(slip.get("arrears") or 0)))) if float(slip.get("lop_days") or 0) else 0
    else:
        basic, allowances, deductions = _pay_components(s)
        payroll = (s.profile or {}).get("payroll") or {}
        comp = payroll.get("components") if isinstance(payroll.get("components"), dict) and payroll.get("components") else None
        owed = float(slip.get("arrears") or 0)
        if comp:
            earn = [{"code": k, "label": label, "kind": "earning", "amount": v} for k, label, v in (
                ("basic", "Basic", basic), ("hra", "House Rent Allowance", _num(comp.get("hra"))),
                ("da", "Dearness Allowance", _num(comp.get("da"))), ("other", "Other Allowances", _num(comp.get("otherAllowances"))),
            ) if v]
            ded_label = "Structure deductions"
        else:
            earn = [x for x in ({"code": "basic", "label": "Basic", "kind": "earning", "amount": basic},
                                {"code": "other", "label": "Allowances (40% of basic, no structure assigned)", "kind": "earning",
                                 "amount": round(allowances - owed, 2)}) if x["amount"]]
            ded_label = "Standard deductions (12% of basic, no structure assigned)"
        if owed:
            earn.append({"code": "arrears", "label": "Arrears", "kind": "earning", "amount": owed})
        struct_ded = deductions  # before the loan instalments, which are slip["lines"] here
        lines = [*earn, *([{"code": "other_deductions", "label": ded_label, "kind": "deduction", "amount": round(struct_ded, 2)}] if struct_ded else []),
                 *(slip.get("lines") or [])]
        gross = round(float(slip["basic"]) + float(slip["allowances"]), 2)
        lop_amount = 0
    return {
        "staff_id": str(s.id), "name": f"{s.first_name} {s.last_name or ''}".strip(), "employee_no": s.employee_no,
        "lines": lines, "gross": gross, "deductions": float(slip["deductions"]), "net": float(slip["net"]),
        "working_days": slip.get("working_days"), "paid_days": slip.get("paid_days"),
        "lop_days": float(slip.get("lop_days") or 0), "lop_amount": lop_amount, "arrears": float(slip.get("arrears") or 0),
    }


@router.get("/payroll/preview")
async def preview_payroll(
    month: str = Query(..., pattern=r"^\d{4}-\d{2}$"),
    staff_id: str | None = Query(None),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """What generating this month's salary would put on each payslip, before
    anything is written: the Create Salary Payment preview (sheet round 9,
    BUG-103), with the Payroll Rules in force (BUG-104). Read-only.

    Each employee also carries the payslip they already have for the month, if
    any, since Submit then asks before regenerating it (and a paid one never is).
    """
    q = select(Staff).where(Staff.status == "active").order_by(Staff.first_name)
    if staff_id:
        try:
            q = q.where(Staff.id == uuid.UUID(str(staff_id)))
        except ValueError as exc:
            raise NotFoundError("No such employee") from exc
    staff = list((await db.execute(q)).scalars())
    slips, rules = await _build_slips(db, staff, month)
    existing = {str(p.staff_id): p for p in (await db.execute(
        select(Payslip).where(Payslip.month == month, Payslip.staff_id.in_([s.id for s in staff]))
    )).scalars()} if staff else {}
    statutory = statutory_on(rules)
    by_id = {str(s.id): s for s in staff}
    out = []
    for sl in slips:
        row = preview_breakdown(by_id[str(sl["staff_id"])], sl, statutory)
        ex = existing.get(row["staff_id"])
        row["existing"] = {"status": ex.status, "net": float(ex.net or 0)} if ex else None
        out.append(row)
    return {
        "month": month, "rules_active": rules_active(rules), "statutory": statutory,
        "employees": out,
        "totals": {k: round(sum(float(r[k]) for r in out), 2) for k in ("gross", "deductions", "net")},
    }


@router.get("/payroll/runs", response_model=list[PayrollRunOut])
async def list_runs(
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[PayrollRunOut]:
    q = select(PayrollRun).order_by(PayrollRun.month.desc())
    rows = list((await db.execute(q)).scalars())
    return [PayrollRunOut.model_validate(_ser(r)) for r in rows]


@router.get("/payroll/payslips", response_model=list[PayslipOut])
async def list_payslips(
    month: str | None = Query(None, pattern=r"^\d{4}-\d{2}$"),
    staff_id: str | None = Query(None),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[PayslipOut]:
    """One month's payslips (?month=), or one employee's for every month
    (?staff_id=: the employee profile's Salary Payments tab). Newest month
    first; both together narrow to that employee's slip for that month."""
    if month is None and staff_id is None:
        raise HTTPException(status_code=422, detail="Give a month (YYYY-MM) or a staff_id.")
    q = select(Payslip)
    if month is not None:
        q = q.where(Payslip.month == month)
    if staff_id is not None:
        try:
            q = q.where(Payslip.staff_id == uuid.UUID(str(staff_id)))
        except ValueError as exc:
            raise NotFoundError("No such employee") from exc
    q = q.order_by(Payslip.month.desc())
    rows = list((await db.execute(q)).scalars())
    return [PayslipOut.model_validate(_ser(r)) for r in rows]


@router.get("/payroll/payslips/mine", response_model=list[PayslipOut])
async def my_payslips(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[PayslipOut]:
    """The logged-in staff member's own payslips, most recent month first."""
    if principal.user_id is None:
        return []
    staff = (await db.execute(
        select(Staff).where(Staff.user_id == principal.user_id)
    )).scalar_one_or_none()
    if staff is None:
        return []
    rows = list((await db.execute(
        select(Payslip).where(Payslip.staff_id == staff.id).order_by(Payslip.month.desc())
    )).scalars())
    return [PayslipOut.model_validate(_ser(r)) for r in rows]


@router.patch("/payroll/payslips/{payslip_id}/pay", response_model=PayslipOut)
async def mark_paid(
    payslip_id: str,
    _: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> PayslipOut:
    repo = PayslipRepository(db)
    row = await repo.get(payslip_id)
    if row is None:
        raise NotFoundError("Payslip not found")
    if float(row.net or 0) <= 0:
        raise AppError("Net pay is zero — assign a salary structure before processing.")
    if row.status == "paid":
        raise ConflictError("This salary is already paid.")
    await repo.update(row, status="paid", paid_at=datetime.now(timezone.utc))
    out = PayslipOut.model_validate(_ser(row))
    # Sheet round 9, BUG-121: the employee is told on their portal's bell.
    await notify_salary_paid(db, school_id=row.school_id, slips=[row])
    return out


@router.post("/payroll/payslips/pay", response_model=PayslipPayOut)
async def process_payment(
    body: PayslipPayIn,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> PayslipPayOut:
    """Salary Payment Process — release a whole month, or one employee's slip.

    Zero-net payslips (an employee with no salary structure) are left pending
    and reported back, rather than being silently marked paid for nothing.
    """
    q = select(Payslip).where(Payslip.month == body.month)
    if body.staff_id:
        q = q.where(Payslip.staff_id == body.staff_id)
    elif body.staff_ids:
        # The payslips ticked on Process Employee Salary (Principal BUG-020).
        q = q.where(Payslip.staff_id.in_(_ids(body.staff_ids)))
    rows = list((await db.execute(q)).scalars())
    if not rows:
        raise NotFoundError(f"No salary generated for {body.month} — create it first.")
    payable = [r for r in rows if r.status != "paid" and float(r.net or 0) > 0]
    if not payable:
        zero = [r for r in rows if float(r.net or 0) <= 0]
        raise ConflictError(
            f"{len(zero)} payslip(s) have zero net pay — assign a salary structure first."
            if zero else f"Salary for {body.month} is already paid."
        )
    now = datetime.now(timezone.utc)
    for r in payable:
        r.status = "paid"
        r.paid_at = now

    run = (await db.execute(
        select(PayrollRun).where(PayrollRun.month == body.month)
    )).scalar_one_or_none()
    run_status = None
    if run is not None:
        still_pending = (await db.execute(
            select(func.count()).select_from(Payslip).where(
                Payslip.month == body.month, Payslip.status != "paid"
            )
        )).scalar() or 0
        run.status = "paid" if not still_pending else "completed"
        run_status = run.status
    # Sheet round 9, BUG-121: each employee paid now is told on their portal's
    # bell. Before the commit (never query after it), and it never raises.
    await notify_salary_paid(db, school_id=active_school_id(principal), slips=payable)
    await db.commit()
    return PayslipPayOut(
        month=body.month, updated=len(payable),
        skipped_zero=len([r for r in rows if float(r.net or 0) <= 0]),
        run_status=run_status,
    )


@router.delete("/payroll/payslips/{payslip_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_payslip(
    payslip_id: str,
    _: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Delete Pending Salary — a processed (paid) payslip is protected."""
    repo = PayslipRepository(db)
    row = await repo.get(payslip_id)
    if row is None:
        raise NotFoundError("Payslip not found")
    if row.status == "paid":
        raise ConflictError("This salary has already been processed and cannot be deleted.")
    month = row.month
    staff_id = row.staff_id
    await repo.delete(row)
    # Arrears that were on it are owed again.
    await db.execute(text(
        "UPDATE salary_revisions SET arrears_paid_in = NULL, updated_at = now() WHERE arrears_paid_in = :m AND staff_id = :s"
    ), {"m": month, "s": staff_id})
    # So is a loan instalment that was on it.
    await db.flush()
    await _settle_loans(db, [staff_id])
    # Keep the run's headline figures honest after the row goes.
    run = (await db.execute(
        select(PayrollRun).where(PayrollRun.month == month)
    )).scalar_one_or_none()
    if run is not None:
        left = list((await db.execute(select(Payslip).where(Payslip.month == month))).scalars())
        run.staff_count = len(left)
        run.total_net = round(sum(float(sl.net) for sl in left), 2)


# ---------------------------------------------------------------------------
# Combined per-staff HR summary (drives the HR & Payroll table + KPI cards)
# ---------------------------------------------------------------------------
@router.get("/summary", response_model=StaffHrSummary)
async def hr_summary(
    month: str | None = Query(None, pattern=r"^\d{4}-\d{2}$"),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StaffHrSummary:
    month = month or _current_month()
    start, end = _month_bounds(month)
    year_start = date_cls(start.year, 1, 1)
    year_end = date_cls(start.year, 12, 31)

    staff = list((await db.execute(select(Staff.id))).scalars())

    # Attendance for the month, per staff (present/total).
    att_q = (
        select(AttendanceRecord.person_id, AttendanceRecord.status, func.count())
        .where(
            AttendanceRecord.person_type == "staff",
            AttendanceRecord.date >= start,
            AttendanceRecord.date <= end,
        )
        .group_by(AttendanceRecord.person_id, AttendanceRecord.status)
    )
    present: dict[str, int] = {}
    total: dict[str, int] = {}
    for person_id, st, n in (await db.execute(att_q)).all():
        pid = str(person_id)
        total[pid] = total.get(pid, 0) + n
        if st in ("present", "late"):
            present[pid] = present.get(pid, 0) + n

    # Approved leave days this calendar year, per staff.
    leave_q = (
        select(LeaveRequest.staff_id, func.coalesce(func.sum(LeaveRequest.days), 0))
        .where(
            LeaveRequest.status == "approved",
            LeaveRequest.from_date >= year_start,
            LeaveRequest.from_date <= year_end,
        )
        .group_by(LeaveRequest.staff_id)
    )
    used_leave = {str(sid): int(days) for sid, days in (await db.execute(leave_q)).all()}

    pending_leave = (await db.execute(
        select(func.count()).select_from(LeaveRequest).where(LeaveRequest.status == "pending")
    )).scalar() or 0

    # What Leave Assign actually granted each employee, so this table agrees
    # with that screen instead of quoting a flat 24 days for everyone. The
    # allotment doc is keyed by staff id → {leave type NAME: days}; only paid
    # types count towards a balance (unpaid leave is uncapped by design).
    types = (await _setting(db, "leave_types")).get("types") or []
    paid_names = [t.get("name") for t in types if t.get("paid") is not False and t.get("name")]
    default_total = sum(
        int(t.get("default_days") or 0) for t in types if t.get("paid") is not False
    ) or ANNUAL_LEAVE_ALLOTMENT
    allotments = (await _setting(db, "leave_allotments")).get("allotments") or {}

    def _allotment_for(pid: str) -> int:
        per_staff = allotments.get(pid)
        if not isinstance(per_staff, dict):
            return default_total
        total = 0
        for name in paid_names:
            try:
                total += int(per_staff.get(name) or 0)
            except (TypeError, ValueError):
                continue
        return total or default_total

    # Payslips for the month, per staff.
    slip_q = select(Payslip.staff_id, Payslip.status, Payslip.net).where(Payslip.month == month)
    slips = {str(sid): (st, float(net)) for sid, st, net in (await db.execute(slip_q)).all()}

    run = (await db.execute(
        select(PayrollRun).where(PayrollRun.month == month)
    )).scalar_one_or_none()

    rows: list[StaffHrRow] = []
    for sid in staff:
        pid = str(sid)
        tot = total.get(pid, 0)
        pres = present.get(pid, 0)
        used = used_leave.get(pid, 0)
        slip = slips.get(pid)
        allotment = _allotment_for(pid)
        rows.append(StaffHrRow(
            staff_id=pid,
            attendance_present=pres,
            attendance_total=tot,
            attendance_pct=round(100.0 * pres / tot, 1) if tot else None,
            leave_allotment=allotment,
            leave_balance=max(allotment - used, 0),
            payroll_status=slip[0] if slip else None,
            net_pay=slip[1] if slip else None,
        ))

    return StaffHrSummary(
        month=month,
        pending_leave=int(pending_leave),
        payroll_total=float(run.total_net) if run else None,
        payroll_status=run.status if run else None,
        rows=rows,
    )
