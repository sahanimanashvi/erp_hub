"""The fee configuration engine's API: components, structures, concessions,
invoice generation, late fees and refunds.

Master spec §15, §16 and §17. The arithmetic lives in ``app.fee_engine`` and is
pure; this module is the I/O around it — resolving which structures apply to a
student, reading their approved concessions, writing the invoice and its lines,
and numbering it from the school's own series.

Students and their placements are read from the ERP's tables with SQL rather than
through an HTTP call: every service in this deployment shares one database, and
``_bill_to`` in fees.py already reads guardians the same way. Wrapping a
cross-table read in a round trip through nginx would add a failure mode and a
token to something the database answers in one query.
"""

from __future__ import annotations

import uuid
from datetime import date as date_cls
from decimal import Decimal

from fastapi import APIRouter, Depends, Query, status
from skolar_common import numbering
from skolar_common.audit import record_audit
from skolar_common.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal, Role
from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
# Module level, not inside the handlers: backend/server.py loads every service
# under the same `app` package name, so a function-local `from app…` resolves to
# whichever service happened to stay resident. tenancy-service's
# test_no_lazy_app_imports guards exactly this.
from app.api.routes.fees import _bill_to
from app.api.scope import billable_student_ids
from app.fee_engine import (
    FREQUENCIES,
    PERIODS_PER_YEAR,
    Charge,
    Concession,
    build_bill,
    installment_dates,
    late_fee,
    money,
    payment_status,
)
from app.models import (
    FeeComponent,
    FeeConcession,
    FeeRefund,
    FeeStructure,
    FeeStructureInstallment,
    Invoice,
    InvoiceItem,
    Payment,
    StudentConcession,
)
from app.schemas import (
    FeeComponentCreate,
    FeeComponentOut,
    FeeComponentUpdate,
    FeeConcessionCreate,
    FeeConcessionOut,
    FeeConcessionUpdate,
    FeeStructureCreate,
    FeeStructureOut,
    FeeStructureUpdate,
    GenerateInvoicesIn,
    GenerateInvoicesOut,
    InvoiceItemOut,
    LateFeeRunIn,
    LateFeeRunOut,
    Ok,
    RefundApproveIn,
    RefundCreate,
    RefundOut,
    StudentConcessionCreate,
    StudentConcessionOut,
    StudentFeeSummary,
)

router = APIRouter(prefix="/api/payments", tags=["fee-config"])

_manage = require(Permission.FEE_MANAGE)
_read = require(Permission.FEE_READ)

# An invoice that still has something to collect.
OPEN_STATUSES = ("pending", "unpaid", "partial", "overdue")


def _is_head(principal: Principal) -> bool:
    """Maker-checker: a refund or a concession that needs approval is approved
    (and a refund paid out) by someone other than the person who asked for it.
    Every FEE_MANAGE holder could do all of it alone, so one fee clerk could
    request a refund, approve it and pay it out, or award a fee waiver and
    approve it. The principal may do both: a small school's head may be the only
    other person there is."""
    return principal.role in (Role.PRINCIPAL, Role.SUPERADMIN)


# ============================================================================
# Components
# ============================================================================
def _component_out(row: FeeComponent) -> FeeComponentOut:
    return FeeComponentOut(
        id=str(row.id), code=row.code, name=row.name, description=row.description,
        category=row.category, refundable=row.refundable, taxable=row.taxable,
        tax_rate=row.tax_rate, display_order=row.display_order, is_active=row.is_active,
        hsn_sac=row.hsn_sac,
    )


@router.get("/fee-components", response_model=list[FeeComponentOut])
async def list_components(
    include_inactive: bool = False,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[FeeComponentOut]:
    stmt = select(FeeComponent)
    if not include_inactive:
        stmt = stmt.where(FeeComponent.is_active.is_(True))
    rows = (
        await db.execute(stmt.order_by(FeeComponent.display_order, FeeComponent.name))
    ).scalars()
    return [_component_out(r) for r in rows]


@router.post("/fee-components", response_model=FeeComponentOut,
             status_code=status.HTTP_201_CREATED)
async def create_component(
    body: FeeComponentCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> FeeComponentOut:
    code = body.code.strip().upper()
    clash = (
        await db.execute(select(FeeComponent).where(FeeComponent.code == code))
    ).scalar_one_or_none()
    if clash is not None:
        raise ConflictError(f'This school already has a fee component coded "{code}" ({clash.name})')
    row = FeeComponent(
        school_id=active_school_id(principal), **{**body.model_dump(), "code": code},
        created_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    out = _component_out(row)
    await db.commit()
    return out


@router.patch("/fee-components/{component_id}", response_model=FeeComponentOut)
async def update_component(
    component_id: str,
    body: FeeComponentUpdate,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> FeeComponentOut:
    row = (
        await db.execute(select(FeeComponent).where(FeeComponent.id == component_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That fee component no longer exists")
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(row, field, value)
    await db.flush()
    out = _component_out(row)
    await db.commit()
    return out


@router.delete("/fee-components/{component_id}", response_model=Ok)
async def delete_component(
    component_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    """Switch a component off, or remove it if nothing was ever priced from it.

    A component named on an invoice is never deleted: the invoice would lose what
    its line was for, and a parent asking about a charge from two years ago has to
    get an answer.
    """
    row = (
        await db.execute(select(FeeComponent).where(FeeComponent.id == component_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That fee component no longer exists")
    priced = int(
        await db.scalar(
            select(func.count()).select_from(FeeStructure)
            .where(FeeStructure.component_id == row.id)
        ) or 0
    )
    billed = int(
        await db.scalar(
            select(func.count()).select_from(InvoiceItem)
            .where(InvoiceItem.component_id == row.id)
        ) or 0
    )
    if priced or billed:
        row.is_active = False
        await db.commit()
        return Ok(ok=True, message=(
            f'"{row.name}" is switched off. It is kept because {priced} fee structure(s) and '
            f"{billed} invoice line(s) refer to it."
        ))
    await db.delete(row)
    await db.commit()
    return Ok(ok=True, message=f'"{row.name}" has been removed.')


# ============================================================================
# Structures
# ============================================================================
def _structure_out(row: FeeStructure, *, component: FeeComponent | None = None,
                   installments: list[FeeStructureInstallment] | None = None) -> FeeStructureOut:
    return FeeStructureOut(
        id=str(row.id),
        component_id=str(row.component_id),
        component_name=component.name if component else None,
        academic_year_id=str(row.academic_year_id) if row.academic_year_id else None,
        class_id=str(row.class_id) if row.class_id else None,
        stream_id=str(row.stream_id) if row.stream_id else None,
        section_id=str(row.section_id) if row.section_id else None,
        student_category=row.student_category,
        frequency=row.frequency,
        amount=row.amount,
        due_day=row.due_day,
        effective_from=row.effective_from,
        effective_to=row.effective_to,
        late_fee_type=row.late_fee_type,
        late_fee_value=row.late_fee_value,
        late_fee_cap=row.late_fee_cap,
        grace_days=row.grace_days,
        is_active=row.is_active,
        notes=row.notes,
        installments=[
            {"id": str(i.id), "seq": i.seq, "label": i.label,
             "amount": str(i.amount), "due_date": i.due_date.isoformat() if i.due_date else None}
            for i in (installments or [])
        ],
    )


async def _components_by_id(db: AsyncSession, ids: set) -> dict:
    if not ids:
        return {}
    return {
        c.id: c
        for c in (await db.execute(select(FeeComponent).where(FeeComponent.id.in_(ids)))).scalars()
    }


@router.get("/fee-structures", response_model=list[FeeStructureOut])
async def list_structures(
    academic_year_id: uuid.UUID | None = None,
    class_id: uuid.UUID | None = None,
    component_id: uuid.UUID | None = None,
    include_inactive: bool = False,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[FeeStructureOut]:
    stmt = select(FeeStructure)
    if academic_year_id:
        stmt = stmt.where(FeeStructure.academic_year_id == academic_year_id)
    if class_id:
        # A structure with no class set prices every class, so it belongs in a
        # class's list too — filtering it out would show a school an incomplete
        # picture of what that class is charged.
        stmt = stmt.where(
            or_(FeeStructure.class_id == class_id, FeeStructure.class_id.is_(None))
        )
    if component_id:
        stmt = stmt.where(FeeStructure.component_id == component_id)
    if not include_inactive:
        stmt = stmt.where(FeeStructure.is_active.is_(True))
    rows = list((await db.execute(stmt.order_by(FeeStructure.created_at))).scalars())
    comps = await _components_by_id(db, {r.component_id for r in rows})
    inst: dict = {}
    if rows:
        for i in (
            await db.execute(
                select(FeeStructureInstallment)
                .where(FeeStructureInstallment.structure_id.in_([r.id for r in rows]))
                .order_by(FeeStructureInstallment.seq)
            )
        ).scalars():
            inst.setdefault(i.structure_id, []).append(i)
    return [
        _structure_out(r, component=comps.get(r.component_id), installments=inst.get(r.id))
        for r in rows
    ]


@router.post("/fee-structures", response_model=FeeStructureOut,
             status_code=status.HTTP_201_CREATED)
async def create_structure(
    body: FeeStructureCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> FeeStructureOut:
    component = (
        await db.execute(select(FeeComponent).where(FeeComponent.id == body.component_id))
    ).scalar_one_or_none()
    if component is None:
        raise NotFoundError("That fee component no longer exists")
    if body.frequency not in FREQUENCIES:
        raise ValidationError(f"Frequency must be one of: {', '.join(FREQUENCIES)}")
    if body.frequency == "CUSTOM" and not body.installments:
        raise ValidationError(
            "A custom frequency needs its own installments — add at least one with its "
            "label, amount and due date."
        )
    school_id = active_school_id(principal)
    row = FeeStructure(
        school_id=school_id,
        **body.model_dump(exclude={"installments"}),
        created_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    for i, inst in enumerate(body.installments, start=1):
        db.add(FeeStructureInstallment(
            school_id=school_id, structure_id=row.id, seq=inst.seq or i,
            label=inst.label, amount=inst.amount, due_date=inst.due_date,
        ))
    await db.flush()
    installments = list(
        (
            await db.execute(
                select(FeeStructureInstallment)
                .where(FeeStructureInstallment.structure_id == row.id)
                .order_by(FeeStructureInstallment.seq)
            )
        ).scalars()
    )
    out = _structure_out(row, component=component, installments=installments)
    await db.commit()
    return out


@router.patch("/fee-structures/{structure_id}", response_model=FeeStructureOut)
async def update_structure(
    structure_id: str,
    body: FeeStructureUpdate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> FeeStructureOut:
    """Change a structure. Invoices already raised from it are NOT repriced.

    An invoice is a statement of what was owed on the day it was issued
    (§49: financial history stays immutable). A school that means to change what a
    family owes cancels the invoice and raises a new one, which leaves a trail.
    """
    row = (
        await db.execute(select(FeeStructure).where(FeeStructure.id == structure_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That fee structure no longer exists")
    touched = body.model_dump(exclude_unset=True, exclude={"installments"})
    if "frequency" in touched and touched["frequency"] not in FREQUENCIES:
        raise ValidationError(f"Frequency must be one of: {', '.join(FREQUENCIES)}")
    for field, value in touched.items():
        setattr(row, field, value)
    if body.installments is not None:
        await db.execute(
            FeeStructureInstallment.__table__.delete().where(
                FeeStructureInstallment.structure_id == row.id
            )
        )
        for i, inst in enumerate(body.installments, start=1):
            db.add(FeeStructureInstallment(
                school_id=row.school_id, structure_id=row.id, seq=inst.seq or i,
                label=inst.label, amount=inst.amount, due_date=inst.due_date,
            ))
    await db.flush()
    component = (
        await db.execute(select(FeeComponent).where(FeeComponent.id == row.component_id))
    ).scalar_one_or_none()
    installments = list(
        (
            await db.execute(
                select(FeeStructureInstallment)
                .where(FeeStructureInstallment.structure_id == row.id)
                .order_by(FeeStructureInstallment.seq)
            )
        ).scalars()
    )
    out = _structure_out(row, component=component, installments=installments)
    await db.commit()
    return out


@router.delete("/fee-structures/{structure_id}", response_model=Ok)
async def delete_structure(
    structure_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    row = (
        await db.execute(select(FeeStructure).where(FeeStructure.id == structure_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That fee structure no longer exists")
    billed = int(
        await db.scalar(
            select(func.count()).select_from(InvoiceItem)
            .where(InvoiceItem.structure_id == row.id)
        ) or 0
    )
    if billed:
        row.is_active = False
        await db.commit()
        return Ok(ok=True, message=(
            f"Switched off. It is kept because {billed} invoice line(s) were priced from it."
        ))
    await db.delete(row)
    await db.commit()
    return Ok(ok=True, message="Removed.")


# ---- Resolution: which structures apply to one student ----
def specificity(row: FeeStructure) -> int:
    """How specific a structure is. The most specific match per component wins.

    Section beats stream beats class beats category, and each dimension a
    structure leaves NULL means "any". Without this a school pricing tuition
    school-wide and then overriding it for Class 12 would bill Class 12 twice.
    """
    return (
        (8 if row.section_id else 0)
        + (4 if row.stream_id else 0)
        + (2 if row.class_id else 0)
        + (1 if row.student_category else 0)
    )


def applies_to(
    row: FeeStructure,
    *,
    class_id: str | None,
    stream_id: str | None,
    section_id: str | None,
    category: str | None,
    on: date_cls,
) -> bool:
    """Whether a structure covers this placement, on this date."""
    if not row.is_active:
        return False
    if row.effective_from and on < row.effective_from:
        return False
    if row.effective_to and on > row.effective_to:
        return False
    for mine, theirs in (
        (row.class_id, class_id), (row.stream_id, stream_id),
        (row.section_id, section_id),
    ):
        if mine and str(mine) != str(theirs or ""):
            return False
    if row.student_category and (row.student_category or "").lower() != (category or "").lower():
        return False
    return True


def resolve_structures(
    structures: list[FeeStructure],
    *,
    class_id: str | None,
    stream_id: str | None,
    section_id: str | None,
    category: str | None,
    on: date_cls,
) -> list[FeeStructure]:
    """One structure per component: the most specific that applies.

    A tie on specificity is broken by the later ``effective_from``, then by the
    newer row — a school correcting a price re-enters it rather than hunting for
    the old one to edit.
    """
    best: dict[str, FeeStructure] = {}
    for row in structures:
        if not applies_to(row, class_id=class_id, stream_id=stream_id,
                          section_id=section_id, category=category, on=on):
            continue
        key = str(row.component_id)
        current = best.get(key)
        if current is None:
            best[key] = row
            continue
        mine, theirs = specificity(row), specificity(current)
        if (mine, row.effective_from or date_cls.min, row.created_at) > (
            theirs, current.effective_from or date_cls.min, current.created_at
        ):
            best[key] = row
    return list(best.values())


# ============================================================================
# Concessions
# ============================================================================
def _concession_out(row: FeeConcession) -> FeeConcessionOut:
    return FeeConcessionOut(
        id=str(row.id), code=row.code, name=row.name, kind=row.kind,
        value_type=row.value_type, value=row.value, max_amount=row.max_amount,
        component_id=str(row.component_id) if row.component_id else None,
        academic_year_id=str(row.academic_year_id) if row.academic_year_id else None,
        class_id=str(row.class_id) if row.class_id else None,
        student_category=row.student_category, needs_approval=row.needs_approval,
        is_active=row.is_active, notes=row.notes,
    )


@router.get("/fee-concessions", response_model=list[FeeConcessionOut])
async def list_concessions(
    include_inactive: bool = False,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[FeeConcessionOut]:
    stmt = select(FeeConcession)
    if not include_inactive:
        stmt = stmt.where(FeeConcession.is_active.is_(True))
    rows = (await db.execute(stmt.order_by(FeeConcession.name))).scalars()
    return [_concession_out(r) for r in rows]


@router.post("/fee-concessions", response_model=FeeConcessionOut,
             status_code=status.HTTP_201_CREATED)
async def create_concession(
    body: FeeConcessionCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> FeeConcessionOut:
    code = body.code.strip().upper()
    clash = (
        await db.execute(select(FeeConcession).where(FeeConcession.code == code))
    ).scalar_one_or_none()
    if clash is not None:
        raise ConflictError(f'This school already has a concession coded "{code}" ({clash.name})')
    if body.value_type == "percent" and body.value > 100:
        raise ValidationError("A percentage concession cannot be more than 100%")
    row = FeeConcession(
        school_id=active_school_id(principal), **{**body.model_dump(), "code": code},
        created_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    out = _concession_out(row)
    await db.commit()
    return out


@router.patch("/fee-concessions/{concession_id}", response_model=FeeConcessionOut)
async def update_concession(
    concession_id: str,
    body: FeeConcessionUpdate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> FeeConcessionOut:
    row = (
        await db.execute(select(FeeConcession).where(FeeConcession.id == concession_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That concession no longer exists")
    changes = body.model_dump(exclude_unset=True)
    switch = (changes.get("needs_approval") is not None
              and bool(changes["needs_approval"]) != bool(row.needs_approval))
    # Switching approval off on a concession with awards waiting for it counts
    # as approving them (_is_head): the person who awarded them cannot.
    if switch and not changes["needs_approval"] and not _is_head(principal):
        mine = await db.scalar(
            select(func.count()).select_from(StudentConcession).where(
                StudentConcession.concession_id == row.id,
                StudentConcession.status == "pending",
                StudentConcession.created_by == principal.user_id,
            )
        )
        if mine:
            raise ForbiddenError(
                "Awards you made of this concession are waiting for approval. Turning approval off "
                "counts as approving them, so someone else must do it."
            )
    for field, value in changes.items():
        setattr(row, field, value)
    if row.value_type == "percent" and row.value > 100:
        raise ValidationError("A percentage concession cannot be more than 100%")
    await db.flush()
    if switch:
        await record_audit(
            db, school_id=row.school_id, actor_user_id=principal.user_id,
            action="fee.concession.approval_" + ("on" if row.needs_approval else "off"),
            entity_type="fee_concession", entity_id=row.id,
            summary=f'Approval {"required" if row.needs_approval else "no longer required"} for {row.name}',
        )
    out = _concession_out(row)
    await db.commit()
    return out


@router.get("/students/{student_id}/concessions", response_model=list[StudentConcessionOut])
async def list_student_concessions(
    student_id: str,
    academic_year_id: uuid.UUID | None = None,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[StudentConcessionOut]:
    """One student's concession awards. The fee office reads any student; a
    parent or student only their own (the same rule as the fee summary) — the
    id in the URL is never enough on its own."""
    if not principal.has(Permission.FEE_MANAGE):
        mine = {str(s) for s in await billable_student_ids(principal, db)}
        if str(student_id) not in mine:
            raise NotFoundError("No concessions for that student")
    stmt = select(StudentConcession).where(StudentConcession.student_id == student_id)
    if academic_year_id:
        stmt = stmt.where(StudentConcession.academic_year_id == academic_year_id)
    rows = list((await db.execute(stmt.order_by(StudentConcession.created_at.desc()))).scalars())
    named = {
        c.id: c
        for c in (
            await db.execute(
                select(FeeConcession).where(
                    FeeConcession.id.in_([r.concession_id for r in rows] or [uuid.uuid4()])
                )
            )
        ).scalars()
    }
    return [
        StudentConcessionOut(
            id=str(r.id), student_id=str(r.student_id),
            concession_id=str(r.concession_id),
            concession_name=(named.get(r.concession_id).name if named.get(r.concession_id) else None),
            academic_year_id=str(r.academic_year_id) if r.academic_year_id else None,
            status=r.status,
            approved_on=r.approved_on, reason=r.reason,
        )
        for r in rows
    ]


@router.post("/students/{student_id}/concessions", response_model=StudentConcessionOut,
             status_code=status.HTTP_201_CREATED)
async def award_concession(
    student_id: str,
    body: StudentConcessionCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentConcessionOut:
    """Award a concession to a student.

    A concession marked ``needs_approval`` lands as 'pending' and reduces nothing
    until somebody approves it — a fee waiver is a decision, and one that happened
    because a clerk picked it from a dropdown is not a decision anybody made.
    """
    concession = (
        await db.execute(select(FeeConcession).where(FeeConcession.id == body.concession_id))
    ).scalar_one_or_none()
    if concession is None:
        raise NotFoundError("That concession no longer exists")
    if not concession.is_active:
        raise ValidationError(f'"{concession.name}" is switched off and cannot be awarded')
    clash = (
        await db.execute(
            select(StudentConcession).where(
                StudentConcession.student_id == student_id,
                StudentConcession.concession_id == body.concession_id,
                StudentConcession.academic_year_id == body.academic_year_id,
            )
        )
    ).scalar_one_or_none()
    if clash is not None:
        raise ConflictError(
            f'This student already holds "{concession.name}" for that session '
            f"({clash.status})."
        )
    approved_now = not concession.needs_approval
    row = StudentConcession(
        school_id=active_school_id(principal),
        student_id=student_id,
        concession_id=body.concession_id,
        academic_year_id=body.academic_year_id,
        status="approved" if approved_now else "pending",
        approved_by=principal.user_id if approved_now else None,
        approved_on=date_cls.today() if approved_now else None,
        reason=body.reason,
        created_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    await record_audit(
        db, school_id=row.school_id, actor_user_id=principal.user_id,
        action="fee.concession.award", entity_type="student_concession",
        entity_id=row.id,
        summary=f'{concession.name} awarded to student {student_id} ({row.status})',
    )
    out = StudentConcessionOut(
        id=str(row.id), student_id=str(row.student_id), concession_id=str(row.concession_id),
        concession_name=concession.name,
        academic_year_id=str(row.academic_year_id) if row.academic_year_id else None,
        status=row.status, approved_on=row.approved_on, reason=row.reason,
    )
    await db.commit()
    return out


@router.get("/student-concessions", response_model=list[StudentConcessionOut])
async def list_awards(
    status_: str | None = Query(default=None, alias="status", pattern=r"^(pending|approved|rejected|withdrawn)$"),
    academic_year_id: uuid.UUID | None = None,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[StudentConcessionOut]:
    """Every student's concession awards — the approval queue and the register.

    Pending first (they are what somebody has to decide), then newest.

    Fee office only (FEE_MANAGE). It took FEE_READ, which every parent and
    student holds, so a student's login read all 582 awards in the school —
    other families' scholarships, waivers and the reasons for them. A family
    reads its own child's through /students/{id}/concessions.
    """
    stmt = select(StudentConcession, FeeConcession).join(
        FeeConcession, FeeConcession.id == StudentConcession.concession_id
    )
    if status_:
        stmt = stmt.where(StudentConcession.status == status_)
    if academic_year_id:
        stmt = stmt.where(StudentConcession.academic_year_id == academic_year_id)
    rows = list((await db.execute(
        stmt.order_by((StudentConcession.status == "pending").desc(), StudentConcession.created_at.desc()).limit(1000)
    )).all())
    names: dict[str, tuple[str, str | None]] = {}
    ids = list({str(a.student_id) for a, _c in rows})
    if ids:
        for r in (await db.execute(text(
            "SELECT id::text AS id, first_name, last_name, admission_no FROM students WHERE id = ANY(CAST(:ids AS uuid[]))"
        ), {"ids": ids})).all():
            names[r.id] = (f"{r.first_name} {r.last_name or ''}".strip(), r.admission_no)
    return [
        StudentConcessionOut(
            id=str(a.id), student_id=str(a.student_id), concession_id=str(a.concession_id),
            concession_name=c.name,
            academic_year_id=str(a.academic_year_id) if a.academic_year_id else None,
            status=a.status, approved_on=a.approved_on, reason=a.reason,
            student_name=names.get(str(a.student_id), (None, None))[0],
            admission_no=names.get(str(a.student_id), (None, None))[1],
        )
        for a, c in rows
    ]


# Which decision may follow which: a pending award is approved, rejected or
# withdrawn; an approved one can only be withdrawn. Re-approving a rejected award
# is a new award, so the history of who refused it is not overwritten.
_DECISIONS = {"pending": {"approved", "rejected", "withdrawn"}, "approved": {"withdrawn"}}


@router.patch("/student-concessions/{award_id}", response_model=StudentConcessionOut)
async def decide_concession(
    award_id: str,
    body: RefundApproveIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentConcessionOut:
    """Approve, reject or withdraw an award. Only 'approved' reduces a bill."""
    row = (
        await db.execute(select(StudentConcession).where(StudentConcession.id == award_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That award no longer exists")
    if body.status not in ("approved", "rejected", "withdrawn"):
        raise ValidationError("A concession award is approved, rejected or withdrawn")
    if body.status not in _DECISIONS.get(row.status, set()):
        raise ConflictError(f"This award is already {row.status}; it cannot be {body.status} now")
    if body.status == "approved" and not _is_head(principal) and str(row.created_by or "") == str(principal.user_id):
        raise ForbiddenError("Someone other than the person who awarded this concession must approve it.")
    row.status = body.status
    row.approved_by = principal.user_id
    row.approved_on = date_cls.today()
    if body.reason:
        row.reason = body.reason
    concession = (
        await db.execute(select(FeeConcession).where(FeeConcession.id == row.concession_id))
    ).scalar_one_or_none()
    await record_audit(
        db, school_id=row.school_id, actor_user_id=principal.user_id,
        action=f"fee.concession.{body.status}", entity_type="student_concession",
        entity_id=row.id,
        summary=f"Concession {body.status} for student {row.student_id}"
                + (f": {body.reason}" if body.reason else ""),
    )
    out = StudentConcessionOut(
        id=str(row.id), student_id=str(row.student_id), concession_id=str(row.concession_id),
        concession_name=concession.name if concession else None,
        academic_year_id=str(row.academic_year_id) if row.academic_year_id else None,
        status=row.status, approved_on=row.approved_on, reason=row.reason,
    )
    await db.commit()
    return out


async def approved_concessions(
    db: AsyncSession, *, student_id: str, academic_year_id: str | None,
    class_id: str | None, category: str | None,
) -> list[Concession]:
    """One student's concessions, as the pure engine wants them.

    Only approved awards, and only concessions whose own scope (session, class,
    category) matches this student — a sibling discount created for Class 1 must
    not follow the child into Class 9.
    """
    rows = list(
        (
            await db.execute(
                select(StudentConcession, FeeConcession)
                .join(FeeConcession, FeeConcession.id == StudentConcession.concession_id)
                .where(
                    StudentConcession.student_id == student_id,
                    StudentConcession.status == "approved",
                    FeeConcession.is_active.is_(True),
                    or_(
                        StudentConcession.academic_year_id.is_(None),
                        StudentConcession.academic_year_id == academic_year_id,
                    ),
                )
            )
        ).all()
    )
    out: list[Concession] = []
    for _award, c in rows:
        if c.academic_year_id and str(c.academic_year_id) != str(academic_year_id or ""):
            continue
        if c.class_id and str(c.class_id) != str(class_id or ""):
            continue
        if c.student_category and (c.student_category or "").lower() != (category or "").lower():
            continue
        out.append(Concession(
            id=str(c.id), name=c.name, kind=c.kind, value_type=c.value_type,
            value=c.value, component_id=str(c.component_id) if c.component_id else None,
            max_amount=c.max_amount or Decimal("0"),
        ))
    return out


# ============================================================================
# Invoice generation (§16)
# ============================================================================
_ROSTER_SQL = text(
    """
    SELECT e.id            AS enrollment_id,
           e.student_id    AS student_id,
           e.class_id      AS class_id,
           e.stream_id     AS stream_id,
           e.section_id    AS section_id,
           e.category      AS category,
           e.academic_year_id AS academic_year_id,
           s.first_name || COALESCE(' ' || s.last_name, '') AS student_name,
           s.user_id       AS student_user_id
      FROM student_enrollments e
      JOIN students s ON s.id = e.student_id
     WHERE e.school_id = CAST(:school AS uuid)
       AND e.academic_year_id = CAST(:year AS uuid)
       AND e.status = 'active'
       -- Typed: an untyped NULL here left Postgres unable to tell the parameter's type, so
       -- generating for a whole class or session (no section chosen) failed with a 500.
       AND (CAST(:section AS uuid) IS NULL OR e.section_id = CAST(:section AS uuid))
       AND (CAST(:klass AS uuid)   IS NULL OR e.class_id   = CAST(:klass   AS uuid))
     ORDER BY e.roll_no NULLS LAST, s.first_name
    """
)


async def _session_window(db: AsyncSession, academic_year_id: str) -> tuple[date_cls, date_cls | None]:
    """The session's start and end, for generating installment dates.

    Falls back to April of the current year — the Indian academic year's usual
    start — rather than to today, which would make every monthly fee fall due on
    whatever day the school happened to press the button.
    """
    row = (
        await db.execute(
            text("SELECT start_date, end_date FROM academic_years WHERE id = CAST(:y AS uuid)"),
            {"y": str(academic_year_id)},
        )
    ).first()
    if row and row[0]:
        return row[0], row[1]
    today = date_cls.today()
    return date_cls(today.year, 4, 1), None


def charges_for(
    structures: list[FeeStructure],
    *,
    components: dict,
    installments: dict,
    session_start: date_cls,
    session_end: date_cls | None,
    period: str | None,
) -> tuple[list[Charge], str]:
    """The charges one student owes for one billing period, and its label.

    ``period`` is one of:
      * ``None``      — everything the structure charges for the whole session
                        (the annual bill)
      * ``"YYYY-MM"`` — the occurrence falling in that month
      * ``"n"``       — the nth installment of a CUSTOM structure

    A structure whose frequency does not fall in the requested period simply
    contributes nothing, which is how a monthly tuition and a one-time admission
    fee can be generated by the same call without the admission fee being charged
    twelve times.
    """
    charges: list[Charge] = []
    labels: set[str] = set()
    for row in structures:
        component = components.get(row.component_id)
        if component is None:
            continue
        base = dict(
            component_id=str(row.component_id),
            component_name=component.name,
            taxable=bool(component.taxable),
            tax_rate=component.tax_rate or Decimal("0"),
            structure_id=str(row.id),
        )
        if row.frequency == "CUSTOM":
            rows = installments.get(row.id) or []
            wanted = None
            if period and period.isdigit():
                wanted = int(period)
            for inst in rows:
                if wanted is not None and inst.seq != wanted:
                    continue
                charges.append(Charge(amount=inst.amount, frequency="CUSTOM",
                                      installment_label=inst.label,
                                      due_date=inst.due_date, **base))
                labels.add(inst.label)
            continue

        dates = installment_dates(row.frequency, session_start=session_start,
                                  session_end=session_end)
        if row.due_day:
            dates = [_with_day(d, row.due_day) for d in dates]
        if period and "-" in period:
            year, _, month = period.partition("-")
            wanted = (int(year), int(month))
            in_month = [d for d in dates if (d.year, d.month) == wanted]
            if row.frequency == "ONE_TIME" and not in_month and dates:
                # A one-time fee falls at the session's start, so a school (or a
                # student) whose first bill is for a later month never got it.
                # Offer it in any month of the session; generate_invoices drops
                # it again once it has been billed to that student.
                first = date_cls(wanted[0], wanted[1], 1)
                last_ok = session_end or date_cls(session_start.year + 1, session_start.month, 1)
                if date_cls(session_start.year, session_start.month, 1) <= first <= last_ok:
                    in_month = [_with_day(first, row.due_day or 1)]
            dates = in_month
        elif period and period.isdigit():
            # A numbered period against a recurring structure means its nth
            # occurrence, counting from the session's start.
            index = int(period) - 1
            dates = dates[index:index + 1] if 0 <= index < len(dates) else []
        for when in dates:
            label = when.strftime("%B %Y") if row.frequency != "ONE_TIME" else None
            charges.append(Charge(amount=row.amount, frequency=row.frequency,
                                  installment_label=label, due_date=when, **base))
            if label:
                labels.add(label)
    if period and len(labels) == 1:
        return charges, next(iter(labels))
    if period:
        return charges, period
    return charges, "Full session"


def occurrence_key(structure_id, frequency: str | None, due_date: date_cls | None, description: str) -> tuple:
    """Which single charge of a structure an invoice line (or a new charge) is.

    A one-time fee has one occurrence per session whatever month it was billed
    in; a recurring one is told apart by its due date (or, for an installment
    with no date, by its label, which is in the description)."""
    if frequency == "ONE_TIME":
        return (str(structure_id), "once")
    if due_date is not None:
        return (str(structure_id), due_date.isoformat())
    return (str(structure_id), description)


def _charge_description(ch: Charge) -> str:
    # The same wording build_bill writes on the invoice line.
    return f"{ch.component_name} — {ch.installment_label}" if ch.installment_label else ch.component_name


def unbilled(charges: list[Charge], billed: set[tuple]) -> list[Charge]:
    """The charges not yet on one of the student's live invoices this session."""
    return [
        c for c in charges
        if not c.structure_id
        or occurrence_key(c.structure_id, c.frequency, c.due_date, _charge_description(c)) not in billed
    ]


async def _billed_occurrences(db: AsyncSession, *, student_id, academic_year_id, frequency: dict) -> set[tuple]:
    rows = (
        await db.execute(
            select(InvoiceItem.structure_id, InvoiceItem.due_date, InvoiceItem.description)
            .join(Invoice, Invoice.id == InvoiceItem.invoice_id)
            .where(
                Invoice.student_id == student_id,
                Invoice.academic_year_id == academic_year_id,
                Invoice.status != "cancelled",
                InvoiceItem.structure_id.is_not(None),
            )
        )
    ).all()
    return {
        occurrence_key(r.structure_id, frequency.get(str(r.structure_id)), r.due_date, r.description)
        for r in rows
    }


def _with_day(when: date_cls, day: int) -> date_cls:
    """The same month, on the school's chosen day, clamped to a real date."""
    last = (date_cls(when.year + when.month // 12, when.month % 12 + 1, 1) - date_cls(
        when.year, when.month, 1)).days
    return date_cls(when.year, when.month, min(day, last))


@router.post("/fee-structures/generate", response_model=GenerateInvoicesOut)
async def generate_invoices(
    body: GenerateInvoicesIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> GenerateInvoicesOut:
    """Raise invoices for a session, class or section, from the fee structures.

    Every invoice carries its lines, its own number from the school's series, and
    the concessions that reduced it — so a family asking why their bill differs
    from their neighbour's can be answered from the invoice.

    Already-invoiced students are skipped, named, and never billed twice: the
    guard is (student, session, period label) among invoices that are not
    cancelled. Running this on the 1st of the month every month is therefore safe,
    which is the only way a school will actually use it.

    ``dry_run`` prices everything and writes nothing. A generation run touches
    every family in a class, and finding out afterwards is too late.
    """
    school_id = active_school_id(principal)
    roster = list(
        (
            await db.execute(
                _ROSTER_SQL,
                {
                    "school": school_id,
                    "year": str(body.academic_year_id),
                    "section": str(body.section_id) if body.section_id else None,
                    "klass": str(body.class_id) if body.class_id else None,
                },
            )
        ).mappings()
    )
    if body.student_ids:
        wanted = {str(s) for s in body.student_ids}
        roster = [r for r in roster if str(r["student_id"]) in wanted]
    if not roster:
        raise AppError(
            "Nobody matches that session and class — there are no active enrollments to bill."
        )

    stmt = select(FeeStructure).where(
        FeeStructure.is_active.is_(True),
        or_(
            FeeStructure.academic_year_id.is_(None),
            FeeStructure.academic_year_id == body.academic_year_id,
        ),
    )
    if body.component_ids:
        stmt = stmt.where(FeeStructure.component_id.in_(body.component_ids))
    all_structures = list((await db.execute(stmt)).scalars())
    if not all_structures:
        raise AppError(
            "No fee structure is priced for that session yet. Set the fees up first "
            "(Fees → Fee Structure)."
        )
    components = await _components_by_id(db, {s.component_id for s in all_structures})
    frequency_of = {str(s.id): s.frequency for s in all_structures}
    installments: dict = {}
    for i in (
        await db.execute(
            select(FeeStructureInstallment)
            .where(FeeStructureInstallment.structure_id.in_([s.id for s in all_structures]))
            .order_by(FeeStructureInstallment.seq)
        )
    ).scalars():
        installments.setdefault(i.structure_id, []).append(i)

    session_start, session_end = await _session_window(db, str(body.academic_year_id))
    on = body.issue_date or date_cls.today()

    created: list[dict] = []
    skipped: list[dict] = []
    total = money(0)
    for person in roster:
        structures = resolve_structures(
            all_structures,
            class_id=str(person["class_id"]) if person["class_id"] else None,
            stream_id=str(person["stream_id"]) if person["stream_id"] else None,
            section_id=str(person["section_id"]) if person["section_id"] else None,
            category=person["category"],
            on=on,
        )
        charges, period_label = charges_for(
            structures, components=components, installments=installments,
            session_start=session_start, session_end=session_end, period=body.period,
        )
        if not charges:
            skipped.append({"student_id": str(person["student_id"]),
                            "student_name": person["student_name"],
                            "reason": "no fee falls due in that period"})
            continue

        already = (
            await db.execute(
                select(Invoice.id).where(
                    Invoice.student_id == person["student_id"],
                    Invoice.academic_year_id == body.academic_year_id,
                    Invoice.period_label == period_label,
                    Invoice.status != "cancelled",
                )
            )
        ).first()
        if already:
            skipped.append({"student_id": str(person["student_id"]),
                            "student_name": person["student_name"],
                            "reason": f"already invoiced for {period_label}"})
            continue
        # The label check above only catches the same period asked for the same
        # way. A full-session run after monthly bills, or an April run after the
        # annual fee was billed as "2026-04", would bill those charges again; so
        # drop every charge already on one of this student's live invoices.
        charges = unbilled(charges, await _billed_occurrences(
            db, student_id=person["student_id"], academic_year_id=body.academic_year_id,
            frequency=frequency_of,
        ))
        if not charges:
            skipped.append({"student_id": str(person["student_id"]),
                            "student_name": person["student_name"],
                            "reason": "every fee in that period is already billed"})
            continue

        concessions = await approved_concessions(
            db, student_id=str(person["student_id"]),
            academic_year_id=str(body.academic_year_id),
            class_id=str(person["class_id"]) if person["class_id"] else None,
            category=person["category"],
        )
        bill = build_bill(charges, concessions)
        if bill.is_empty:
            skipped.append({"student_id": str(person["student_id"]),
                            "student_name": person["student_name"],
                            "reason": "nothing to charge after concessions"})
            continue

        due = body.due_date or min(
            (line.due_date for line in bill.lines if line.due_date), default=None
        )
        total = money(total + bill.net_total)
        if body.dry_run:
            created.append({
                "student_id": str(person["student_id"]),
                "student_name": person["student_name"],
                "amount": str(bill.net_total),
                "discount": str(bill.discount_total),
                "lines": len(bill.lines),
                "period": period_label,
                "due_date": due.isoformat() if due else None,
            })
            continue

        invoice = Invoice(
            school_id=school_id,
            invoice_no=await numbering.allocate(
                db, school_id=school_id, doc_type="invoice",
            ),
            recipient_user_id=await _bill_to(db, person["student_id"], principal.user_id),
            student_id=person["student_id"],
            student_name=person["student_name"],
            title=f"{period_label} fees",
            period_label=period_label,
            academic_year_id=body.academic_year_id,
            class_id=person["class_id"],
            section_id=person["section_id"],
            enrollment_id=person["enrollment_id"],
            subtotal=bill.subtotal,
            discount=bill.discount_total,
            tax_total=bill.tax_total,
            amount=bill.net_total,
            due_date=due,
            issued_on=on,
            notes=body.notes,
            terms=body.terms,
            status=payment_status(net_total=bill.net_total, paid=money(0), due_date=due, on=on),
            issued_by=principal.user_id,
        )
        db.add(invoice)
        await db.flush()
        for seq, line in enumerate(bill.lines, start=1):
            db.add(InvoiceItem(
                school_id=school_id, invoice_id=invoice.id,
                component_id=line.component_id, description=line.description,
                quantity=line.quantity, unit_amount=line.unit_amount,
                discount=line.discount, tax_rate=line.tax_rate,
                tax_amount=line.tax_amount, amount=line.amount,
                concessions=line.concessions, due_date=line.due_date, seq=seq,
                structure_id=line.structure_id or next(
                    (c.structure_id for c in charges if c.component_id == line.component_id), None
                ),
            ))
        created.append({
            "student_id": str(person["student_id"]),
            "student_name": person["student_name"],
            "invoice_id": str(invoice.id),
            "invoice_no": invoice.invoice_no,
            "amount": str(bill.net_total),
            "discount": str(bill.discount_total),
            "lines": len(bill.lines),
            "period": period_label,
            "due_date": due.isoformat() if due else None,
        })

    if body.dry_run:
        # The numbering engine's counter moved for anything allocated above; the
        # rollback releases those numbers as unused, which is what a draft that was
        # abandoned should do.
        await db.rollback()
    else:
        await record_audit(
            db, school_id=school_id, actor_user_id=principal.user_id,
            action="fee.invoices.generate", entity_type="invoice",
            summary=f"{len(created)} invoice(s) raised for {body.period or 'the session'}, "
                    f"{len(skipped)} skipped, total {total}",
        )
        await db.commit()
    return GenerateInvoicesOut(
        created=len(created), skipped=len(skipped), dry_run=body.dry_run,
        total_amount=total, invoices=created, skipped_students=skipped,
    )


# ============================================================================
# Late fees (§15)
# ============================================================================
@router.post("/late-fees/apply", response_model=LateFeeRunOut)
async def apply_late_fees(
    body: LateFeeRunIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> LateFeeRunOut:
    """Add the late fee to every overdue invoice, using each one's own rule.

    The rule comes from the structures the invoice was priced from, so a school
    that charges 2% a month on tuition and nothing on transport gets exactly that.
    An invoice already charged today is skipped — running the sweep twice in one
    day must not charge twice — and ``dry_run`` shows the bill before it is sent.
    """
    school_id = active_school_id(principal)
    on = body.as_of or date_cls.today()
    invoices = list(
        (
            await db.execute(
                select(Invoice).where(
                    Invoice.status.in_(OPEN_STATUSES),
                    Invoice.due_date.is_not(None),
                    Invoice.due_date < on,
                )
            )
        ).scalars()
    )
    if not invoices:
        return LateFeeRunOut(charged=0, skipped=0, total=money(0), dry_run=body.dry_run,
                             invoices=[])

    structures_by_invoice: dict = {}
    for item, structure in (
        await db.execute(
            select(InvoiceItem, FeeStructure)
            .join(FeeStructure, FeeStructure.id == InvoiceItem.structure_id)
            .where(InvoiceItem.invoice_id.in_([i.id for i in invoices]))
        )
    ).all():
        structures_by_invoice.setdefault(item.invoice_id, []).append(structure)

    charged: list[dict] = []
    skipped = 0
    total = money(0)
    for invoice in invoices:
        if invoice.late_fee_applied_on == on:
            skipped += 1
            continue
        rules = [s for s in structures_by_invoice.get(invoice.id, []) if s.late_fee_type != "none"]
        if not rules:
            skipped += 1
            continue
        # One invoice, one late fee: the strictest rule its components carry. Adding
        # a fee per component would charge a family several times for one late
        # payment.
        rule = max(rules, key=lambda s: (s.late_fee_value or 0))
        outstanding = money(invoice.amount) - money(invoice.amount_paid)
        fee = late_fee(
            outstanding=outstanding, due_date=invoice.due_date, on=on,
            fee_type=rule.late_fee_type, value=rule.late_fee_value,
            grace_days=rule.grace_days, cap=rule.late_fee_cap,
        )
        if fee <= money(0):
            skipped += 1
            continue
        total = money(total + fee)
        charged.append({
            "invoice_id": str(invoice.id), "invoice_no": invoice.invoice_no,
            "student_name": invoice.student_name, "late_fee": str(fee),
            "was_due": invoice.due_date.isoformat() if invoice.due_date else None,
        })
        if body.dry_run:
            continue
        invoice.fine = money(invoice.fine) + fee
        invoice.amount = money(invoice.amount) + fee
        invoice.late_fee_applied_on = on
        invoice.status = payment_status(
            net_total=invoice.amount, paid=invoice.amount_paid, refunded=invoice.refunded,
            due_date=invoice.due_date, on=on,
        )
        db.add(InvoiceItem(
            school_id=school_id, invoice_id=invoice.id, component_id=None,
            description=f"Late fee ({on.isoformat()})", quantity=Decimal("1"),
            unit_amount=fee, amount=fee, seq=900,
        ))

    if body.dry_run:
        await db.rollback()
    else:
        await record_audit(
            db, school_id=school_id, actor_user_id=principal.user_id,
            action="fee.late_fees.apply", entity_type="invoice",
            summary=f"Late fees added to {len(charged)} invoice(s) as of {on}, total {total}",
        )
        await db.commit()
    return LateFeeRunOut(charged=len(charged), skipped=skipped, total=total,
                         dry_run=body.dry_run, invoices=charged)


# ============================================================================
# Refunds (§17)
# ============================================================================
def _refund_out(row: FeeRefund, invoice: Invoice | None = None) -> RefundOut:
    return RefundOut(
        id=str(row.id), refund_no=row.refund_no, invoice_id=str(row.invoice_id),
        payment_id=str(row.payment_id) if row.payment_id else None,
        student_id=str(row.student_id) if row.student_id else None,
        amount=row.amount, reason=row.reason, method=row.method, reference=row.reference,
        status=row.status, approved_on=row.approved_on, paid_on=row.paid_on, notes=row.notes,
        invoice_no=invoice.invoice_no if invoice else None,
        student_name=invoice.student_name if invoice else None,
    )


# Which decision may follow which. A paid refund is final; a rejected one stays
# rejected (asking again is a new request, so the refusal is not overwritten).
_REFUND_STEPS = {"requested": {"approved", "rejected"}, "approved": {"paid", "rejected"}}
_REFUND_METHODS = ("bank", "cash", "cheque", "upi")


@router.get("/refunds", response_model=Page[RefundOut])
async def list_refunds(
    pg: PaginationParams = Depends(),
    status_filter: str | None = Query(default=None, alias="status"),
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[RefundOut]:
    """The school's refund register. Fee office only (FEE_MANAGE): with
    FEE_READ any parent or student could list every family's refunds, with the
    student's name, amount and reason."""
    stmt = select(FeeRefund, Invoice).join(Invoice, Invoice.id == FeeRefund.invoice_id)
    if status_filter:
        stmt = stmt.where(FeeRefund.status == status_filter)
    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    # Open requests first: they are what somebody has to act on.
    rows = (
        await db.execute(
            stmt.order_by(FeeRefund.status.in_(("requested", "approved")).desc(), FeeRefund.created_at.desc())
            .limit(pg.limit).offset(pg.offset)
        )
    ).all()
    return Page.create([_refund_out(r, i) for r, i in rows], total=total, params=pg)


@router.post("/refunds", response_model=RefundOut, status_code=status.HTTP_201_CREATED)
async def request_refund(
    body: RefundCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> RefundOut:
    """Ask for money to be returned. Nothing leaves until it is approved and paid.

    Refused if the amount is more than the family has actually paid, less whatever
    has already been refunded — an over-refund is a school paying out money it
    never took.
    """
    # Locked: two requests at once must not both fit under the same refundable sum.
    invoice = (
        await db.execute(select(Invoice).where(Invoice.id == body.invoice_id).with_for_update())
    ).scalar_one_or_none()
    if invoice is None:
        raise NotFoundError("That invoice no longer exists")
    if body.method not in _REFUND_METHODS:
        raise ValidationError("A refund is paid by bank, cash, cheque or UPI")
    if body.payment_id:
        payment = (
            await db.execute(select(Payment).where(Payment.id == body.payment_id))
        ).scalar_one_or_none()
        if payment is None or payment.invoice_id != invoice.id:
            raise ValidationError("That receipt is not a payment on this invoice")
    already = money(
        await db.scalar(
            select(func.coalesce(func.sum(FeeRefund.amount), 0)).where(
                FeeRefund.invoice_id == invoice.id,
                FeeRefund.status.in_(("requested", "approved", "paid")),
            )
        ) or 0
    )
    refundable = money(invoice.amount_paid) - already
    if money(body.amount) > refundable:
        raise ValidationError(
            f"Only {refundable} can be refunded on this invoice — "
            f"{money(invoice.amount_paid)} was paid and {already} is already refunded "
            f"or awaiting a refund."
        )
    row = FeeRefund(
        school_id=active_school_id(principal),
        invoice_id=invoice.id,
        payment_id=body.payment_id,
        student_id=invoice.student_id,
        amount=money(body.amount),
        reason=body.reason,
        method=body.method,
        reference=body.reference,
        status="requested",
        requested_by=principal.user_id,
        notes=body.notes,
    )
    db.add(row)
    await db.flush()
    await record_audit(
        db, school_id=row.school_id, actor_user_id=principal.user_id,
        action="fee.refund.request", entity_type="fee_refund", entity_id=row.id,
        summary=f"Refund of {row.amount} requested on invoice {invoice.invoice_no or invoice.id}: "
                f"{body.reason}",
    )
    out = _refund_out(row, invoice)
    await db.commit()
    return out


@router.patch("/refunds/{refund_id}", response_model=RefundOut)
async def decide_refund(
    refund_id: str,
    body: RefundApproveIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> RefundOut:
    """Approve, reject or mark a refund paid.

    Money leaves at 'paid', and only there does the invoice's refunded total move.
    A refund is never recorded as a negative payment: netting the two would make a
    day's collection figure meaningless, and the audit trail would stop being able
    to say what came in.
    """
    # Locked, then the invoice: two "mark paid" clicks must not both see
    # 'approved' and pay the money out twice.
    row = (
        await db.execute(select(FeeRefund).where(FeeRefund.id == refund_id).with_for_update())
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That refund no longer exists")
    if body.status not in ("approved", "rejected", "paid"):
        raise ValidationError("A refund is approved, rejected or marked paid")
    if row.status == "paid":
        raise ConflictError("That refund has already been paid out")
    if body.status == "paid" and row.status != "approved":
        raise ValidationError("A refund is approved before it is paid out")
    if body.status not in _REFUND_STEPS.get(row.status, set()):
        raise ConflictError(f"This refund is already {row.status}; it cannot be {body.status} now")
    if (body.status in ("approved", "paid") and not _is_head(principal)
            and str(row.requested_by or "") == str(principal.user_id)):
        raise ForbiddenError(
            "Someone other than the person who asked for this refund must approve it and pay it out."
        )

    invoice = (
        await db.execute(select(Invoice).where(Invoice.id == row.invoice_id).with_for_update())
    ).scalar_one_or_none()
    row.status = body.status
    row.approved_by = principal.user_id
    row.approved_on = row.approved_on or date_cls.today()
    if body.reason:
        row.notes = body.reason
    if body.status == "paid":
        row.paid_on = date_cls.today()
        row.refund_no = row.refund_no or await numbering.allocate(
            db, school_id=row.school_id, doc_type="refund",
        )
        if invoice is not None:
            invoice.refunded = money(invoice.refunded) + money(row.amount)
            invoice.status = payment_status(
                net_total=invoice.amount, paid=invoice.amount_paid,
                refunded=invoice.refunded, due_date=invoice.due_date,
            )
        if row.payment_id:
            payment = (
                await db.execute(select(Payment).where(Payment.id == row.payment_id))
            ).scalar_one_or_none()
            if payment is not None:
                payment.refunded = money(payment.refunded) + money(row.amount)
    await record_audit(
        db, school_id=row.school_id, actor_user_id=principal.user_id,
        action=f"fee.refund.{body.status}", entity_type="fee_refund", entity_id=row.id,
        summary=f"Refund of {row.amount} {body.status}"
                + (f": {body.reason}" if body.reason else ""),
    )
    out = _refund_out(row, invoice)
    await db.commit()
    return out


# ============================================================================
# What a family owes
# ============================================================================
@router.get("/students/{student_id}/fee-summary", response_model=StudentFeeSummary)
async def student_fee_summary(
    student_id: str,
    academic_year_id: uuid.UUID | None = None,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentFeeSummary:
    """One student's whole fee position: billed, paid, refunded, outstanding.

    The number a parent asks for at a counter and the one a reminder quotes, from
    one query, so the two cannot disagree.
    """
    # A parent or student may only read their own. The fee office (FEE_MANAGE)
    # reads any student in the school, which is the point of its own screen.
    if not principal.has(Permission.FEE_MANAGE):
        mine = {str(s) for s in await billable_student_ids(principal, db)}
        if str(student_id) not in mine:
            raise NotFoundError("No fee record for that student")

    stmt = select(Invoice).where(Invoice.student_id == student_id, Invoice.status != "cancelled")
    if academic_year_id:
        stmt = stmt.where(Invoice.academic_year_id == academic_year_id)
    invoices = list((await db.execute(stmt.order_by(Invoice.due_date.nulls_last()))).scalars())
    billed = money(sum((money(i.amount) for i in invoices), money(0)))
    paid = money(sum((money(i.amount_paid) for i in invoices), money(0)))
    refunded = money(sum((money(i.refunded) for i in invoices), money(0)))
    today = date_cls.today()
    overdue = money(sum(
        (money(i.amount) - money(i.amount_paid)
         for i in invoices if i.due_date and i.due_date < today and i.amount_paid < i.amount),
        money(0),
    ))
    concessions = await approved_concessions(
        db, student_id=str(student_id),
        academic_year_id=str(academic_year_id) if academic_year_id else None,
        class_id=None, category=None,
    )
    return StudentFeeSummary(
        student_id=str(student_id),
        invoices=len(invoices),
        billed=billed,
        paid=paid,
        refunded=refunded,
        outstanding=money(billed - paid),
        overdue=overdue,
        concessions=[c.name for c in concessions],
        next_due=next((i.due_date for i in invoices
                       if i.due_date and money(i.amount_paid) < money(i.amount)), None),
    )
