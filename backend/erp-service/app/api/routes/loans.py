"""Staff loans — request, approve/reject, and track repayment."""

from __future__ import annotations

from datetime import date as date_cls

from fastapi import APIRouter, Depends, status
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError
from skolar_common.rbac import Permission, Principal, Role
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.self_link import resolve_my_staff
from app.api.serialize import orm_to_dict as _ser
from app.models import Staff, StaffLoan
from app.schemas import StaffLoanCreate, StaffLoanOut, StaffLoanUpdate
from app.staff_notices import KIND_LOAN, loan_notice, notify_staff

router = APIRouter(prefix="/api/erp/hr/loans", tags=["loans"])

_read = require(Permission.HR_READ)
_edit = require(Permission.STAFF_WRITE)

# Which status may follow which. A pending loan is approved or rejected; an
# approved one is only closed. Any change used to be taken, so a loan already
# paid out could be set back to "rejected" and payroll (hr.py _loan_emis, which
# recovers approved and closed loans) stopped deducting it.
_LOAN_STEPS = {"pending": {"approved", "rejected"}, "approved": {"closed"}}


def _is_head(principal: Principal) -> bool:
    return principal.role in (Role.PRINCIPAL, Role.SUPERADMIN)


def _out(row: StaffLoan) -> StaffLoanOut:
    """Explicit build — avoids orm_to_dict touching the update-expired updated_at."""
    return StaffLoanOut(
        id=str(row.id), staff_id=str(row.staff_id), amount=row.amount, reason=row.reason,
        installments=row.installments, monthly_emi=row.monthly_emi, status=row.status,
        requested_at=row.requested_at, approved_at=row.approved_at, notes=row.notes,
    )


@router.post("", response_model=StaffLoanOut, status_code=status.HTTP_201_CREATED)
async def create_loan(
    body: StaffLoanCreate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StaffLoanOut:
    emi = round(body.amount / max(1, body.installments))
    row = StaffLoan(
        school_id=active_school_id(principal), staff_id=body.staff_id, amount=body.amount,
        reason=body.reason, installments=body.installments, monthly_emi=emi, status="pending",
        requested_at=date_cls.today(),
    )
    db.add(row)
    await db.flush()
    out = _out(row)
    # Sheet round 9, BUG-125: the employee hears of the loan recorded for them.
    title, msg = loan_notice("applied", row.amount, row.installments, row.monthly_emi)
    await notify_staff(db, school_id=row.school_id, staff_id=row.staff_id, kind=KIND_LOAN, title=title, body=msg, reference_id=row.id)
    await db.commit()
    return out


@router.get("", response_model=list[dict])
async def list_loans(
    status_filter: str | None = None,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    sql = (
        "SELECT l.id, l.staff_id::text, l.amount, l.reason, l.installments, l.monthly_emi, "
        "l.status, l.requested_at, l.approved_at, l.notes, s.first_name, s.last_name, s.employee_no, "
        # Recovered = the loan instalments on the employee's payslips (hr.py
        # _loan_emis puts them there), so the figure is what payroll deducted.
        "COALESCE((SELECT SUM((x->>'amount')::numeric) FROM payslips p, jsonb_array_elements(p.lines) x "
        "  WHERE p.staff_id = l.staff_id AND x->>'code' = 'loan' AND x->>'loan_id' = l.id::text), 0) AS recovered "
        "FROM staff_loans l JOIN staff s ON s.id = l.staff_id"
    )
    params: dict = {}
    if status_filter:
        sql += " WHERE l.status = :st"
        params["st"] = status_filter
    rows = (await db.execute(text(sql + " ORDER BY l.requested_at DESC"), params)).all()
    return [{
        "id": str(r.id), "staff_id": r.staff_id, "amount": r.amount, "reason": r.reason,
        "installments": r.installments, "monthly_emi": r.monthly_emi, "status": r.status,
        "requested_at": r.requested_at.isoformat() if r.requested_at else None,
        "approved_at": r.approved_at.isoformat() if r.approved_at else None,
        "notes": r.notes, "employee_no": r.employee_no,
        "recovered": float(r.recovered or 0),
        "outstanding": max(0.0, float(r.amount or 0) - float(r.recovered or 0)) if r.status in ("approved", "closed") else None,
        "staff_name": f"{r.first_name} {r.last_name or ''}".strip(),
    } for r in rows]


@router.patch("/{loan_id}", response_model=StaffLoanOut)
async def update_loan(
    loan_id: str,
    body: StaffLoanUpdate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StaffLoanOut:
    row = (await db.execute(select(StaffLoan).where(StaffLoan.id == loan_id))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Loan not found")
    before = row.status
    changed = bool(body.status) and body.status != before
    if changed and body.status not in _LOAN_STEPS.get(before, set()):
        raise ConflictError(f"This loan is already {before}; it cannot be {body.status} now")
    # Whoever approves a loan is not the one borrowing it: the HR office could
    # record a loan for themselves and approve it. A small school's principal
    # may do both (there is nobody above them to ask).
    if changed and body.status == "approved" and not _is_head(principal):
        mine = await resolve_my_staff(db, principal)
        if mine is not None and str(mine.id) == str(row.staff_id):
            raise ForbiddenError("You cannot approve your own loan. Ask the principal or another member of the office.")
    if body.notes is not None:
        row.notes = body.notes
    if changed:
        row.status = body.status
        if body.status == "approved" and row.approved_at is None:
            row.approved_at = date_cls.today()
            row.approved_by = principal.user_id
        await record_audit(db, school_id=row.school_id, actor_user_id=principal.user_id, action=f"loan.{row.status}",
                           entity_type="staff_loan", entity_id=row.id,
                           summary=f"Staff loan of {row.amount} ({row.installments} instalments) {before} -> {row.status}")
    out = _out(row)
    # Sheet round 9, BUG-125: approved, rejected or closed reaches the employee.
    if changed and row.status in ("approved", "rejected", "closed"):
        title, msg = loan_notice(row.status, row.amount, row.installments, row.monthly_emi)
        await notify_staff(db, school_id=row.school_id, staff_id=row.staff_id, kind=KIND_LOAN, title=title, body=msg, reference_id=row.id)
    await db.commit()
    return out


@router.get("/mine", response_model=list[dict])
async def my_loans(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    if principal.user_id is None:
        return []
    st = (await db.execute(
        select(Staff.id).where(Staff.user_id == principal.user_id)
    )).first()
    if st is None:
        return []
    rows = list((await db.execute(
        select(StaffLoan).where(StaffLoan.staff_id == st.id).order_by(StaffLoan.requested_at.desc())
    )).scalars())
    # What payroll has taken back so far, as on the principal's list: the loan
    # lines on this employee's payslips (sheet round 9, BUG-125).
    recovered = {r.lid: float(r.total or 0) for r in (await db.execute(text(
        "SELECT x->>'loan_id' AS lid, SUM((x->>'amount')::numeric) AS total FROM payslips p, jsonb_array_elements(p.lines) x "
        "WHERE p.staff_id = :s AND x->>'code' = 'loan' GROUP BY 1"
    ), {"s": st.id})).all()} if rows else {}
    return [{
        "id": str(r.id), "amount": r.amount, "reason": r.reason, "installments": r.installments,
        "monthly_emi": r.monthly_emi, "status": r.status,
        "requested_at": r.requested_at.isoformat() if r.requested_at else None,
        "approved_at": r.approved_at.isoformat() if r.approved_at else None,
        "recovered": recovered.get(str(r.id), 0.0),
        "outstanding": max(0.0, float(r.amount or 0) - recovered.get(str(r.id), 0.0)) if r.status in ("approved", "closed") else None,
    } for r in rows]
