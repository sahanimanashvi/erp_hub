"""Fee catalog + invoices + collection summary."""

from __future__ import annotations

import uuid

from decimal import Decimal

from datetime import date

from fastapi import APIRouter, Depends, status
from skolar_common import numbering
from skolar_common.audit import record_audit
from skolar_common.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy import and_, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.scope import billable_student_ids, may_see_invoice
from app.api.serialize import orm_to_dict as _ser, receipt_no
from app.models import Invoice, Payment
from app.repositories import FeeItemRepository, InvoiceRepository
from app.schemas import (
    CollectionSummary,
    FeeItemAssignIn,
    FeeItemAssignOut,
    FeeItemCreate,
    FeeItemOut,
    FeeItemUpdate,
    InvoiceCreate,
    InvoiceDiscountIn,
    InvoiceFineIn,
    InvoiceOut,
    Ok,
    TransactionOut,
)

router = APIRouter(prefix="/api/payments", tags=["fees"])

_manage = require(Permission.FEE_MANAGE)
_read = require(Permission.FEE_READ)


def _can_manage(p: Principal) -> bool:
    return p.has(Permission.FEE_MANAGE)


async def _bill_to(db: AsyncSession, student_id, fallback):
    """Who an invoice for this child is addressed to.

    ``recipient_user_id`` used to fall straight back to whoever issued the
    invoice, so a fee raised by the office — every admission fee, for one — was
    addressed to the principal who clicked the button. The family still saw it
    (Fees reads by ``student_id``), but every reminder and notification went to
    the principal, and the principal's own Fees page filled up with other
    people's children.

    The family, then: the pupil's primary guardian if they have a login, else
    the pupil's own, and only then the caller — an invoice with no recipient at
    all would be invisible to the notification fan-out.
    """
    if not student_id:
        return fallback
    row = (await db.execute(text(
        "SELECT g.user_id FROM guardians g "
        "JOIN student_guardians sg ON sg.guardian_id = g.id "
        "WHERE sg.student_id = :sid AND g.user_id IS NOT NULL "
        "ORDER BY sg.is_primary DESC, g.created_at ASC LIMIT 1"
    ), {"sid": str(student_id)})).first()
    if row and row[0]:
        return row[0]
    row = (await db.execute(text(
        "SELECT user_id FROM students WHERE id = :sid AND user_id IS NOT NULL"
    ), {"sid": str(student_id)})).first()
    return row[0] if row and row[0] else fallback


# An invoice that still has something to collect. The seeds write "unpaid" as
# well as "pending", so match on "not settled" rather than one literal.
_OPEN = ("pending", "unpaid", "partial")


def _status_for(amount: Decimal, paid: Decimal) -> str:
    if paid >= amount:
        return "paid"
    if paid > 0:
        return "partial"
    return "pending"


async def _open_invoices_for_item(db: AsyncSession, item_id: str) -> list[Invoice]:
    rows = await db.execute(
        select(Invoice).where(Invoice.fee_item_id == item_id, Invoice.status.in_(_OPEN))
    )
    return list(rows.scalars())


# --------------------------------------------------------------------------- #
# Fee catalog
# --------------------------------------------------------------------------- #
@router.post("/fee-items", response_model=FeeItemOut, status_code=status.HTTP_201_CREATED)
async def create_fee_item(
    body: FeeItemCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> FeeItemOut:
    row = await FeeItemRepository(db).create(
        school_id=active_school_id(principal), **body.model_dump()
    )
    return FeeItemOut.model_validate(_ser(row))


@router.get("/fee-items", response_model=Page[FeeItemOut])
async def list_fee_items(
    pg: PaginationParams = Depends(),
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[FeeItemOut]:
    rows, total = await FeeItemRepository(db).list_paginated(limit=pg.limit, offset=pg.offset)
    return Page.create([FeeItemOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.patch("/fee-items/{item_id}", response_model=FeeItemOut)
async def update_fee_item(
    item_id: str,
    body: FeeItemUpdate,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> FeeItemOut:
    repo = FeeItemRepository(db)
    row = await repo.get(item_id)
    if row is None:
        raise NotFoundError("Fee item not found")
    changes = body.model_dump(exclude_unset=True)
    old_amount = Decimal(row.amount)
    await repo.update(row, **changes)
    # A fee-structure change flows to the dues it raised: every invoice still
    # open against this item is re-priced (net of its own discount + fine), so
    # the student's payable reflects the new structure without re-issuing.
    if "amount" in changes and Decimal(row.amount) != old_amount:
        inv_repo = InvoiceRepository(db)
        for inv in await _open_invoices_for_item(db, item_id):
            new_amount = Decimal(row.amount) - Decimal(inv.discount or 0) + Decimal(inv.fine or 0)
            if new_amount < Decimal(inv.amount_paid):
                new_amount = Decimal(inv.amount_paid)
            await inv_repo.update(
                inv, amount=new_amount, status=_status_for(new_amount, Decimal(inv.amount_paid))
            )
    return FeeItemOut.model_validate(_ser(row))


@router.delete("/fee-items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_fee_item(
    item_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    repo = FeeItemRepository(db)
    row = await repo.get(item_id)
    if row is None:
        raise NotFoundError("Fee item not found")
    # Money has been collected against it: the fee records must not be orphaned.
    settled = await db.scalar(
        select(func.count()).select_from(Invoice).where(
            Invoice.fee_item_id == item_id, Invoice.amount_paid > 0
        )
    )
    if settled:
        raise ConflictError(
            f"This fee is in use: {settled} invoice(s) already have payments against it. "
            "Deactivate it instead of deleting."
        )
    # Nothing collected yet — withdraw the dues it raised so no student keeps
    # owing a fee that no longer exists.
    inv_repo = InvoiceRepository(db)
    for inv in await _open_invoices_for_item(db, item_id):
        await inv_repo.update(inv, status="cancelled")
    await repo.delete(row)


@router.get("/fee-items/{item_id}/usage")
async def fee_item_usage(
    item_id: str,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """How many invoices reference a fee item — lets the UI warn before a delete."""
    live = Invoice.status != "cancelled"
    total = await db.scalar(
        select(func.count()).select_from(Invoice).where(Invoice.fee_item_id == item_id, live)
    )
    settled = await db.scalar(
        select(func.count()).select_from(Invoice).where(
            Invoice.fee_item_id == item_id, Invoice.amount_paid > 0
        )
    )
    return {"invoices": int(total or 0), "with_payments": int(settled or 0)}


@router.post("/fee-items/{item_id}/assign", response_model=FeeItemAssignOut,
             status_code=status.HTTP_201_CREATED)
async def assign_fee_item(
    item_id: str,
    body: FeeItemAssignIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> FeeItemAssignOut:
    """Raise the fee for a set of students (a class, a route…): one invoice each,
    priced from the item. Students who already hold an invoice for it are skipped,
    so applying a class fee twice never double-bills."""
    item = await FeeItemRepository(db).get(item_id)
    if item is None:
        raise NotFoundError("Fee item not found")
    school_id = active_school_id(principal)
    existing = set(
        str(sid) for sid in (await db.execute(
            select(Invoice.student_id).where(
                Invoice.fee_item_id == item_id, Invoice.status != "cancelled",
                Invoice.student_id.is_not(None),
            )
        )).scalars()
    )
    repo = InvoiceRepository(db)
    created = skipped = 0
    for st in body.students:
        if st.student_id in existing:
            skipped += 1
            continue
        existing.add(st.student_id)
        await repo.create(
            school_id=school_id,
            recipient_user_id=st.recipient_user_id
            or await _bill_to(db, st.student_id, principal.user_id),
            student_id=st.student_id,
            student_name=st.student_name,
            fee_item_id=item_id,
            title=item.name,
            amount=item.amount,
            subtotal=item.amount,
            due_date=item.due_date,
            issued_on=date.today(),
            invoice_no=await numbering.allocate(db, school_id=school_id, doc_type="invoice"),
            issued_by=principal.user_id,
        )
        created += 1
    return FeeItemAssignOut(created=created, skipped=skipped)


# --------------------------------------------------------------------------- #
# Invoices
# --------------------------------------------------------------------------- #
@router.post("/invoices", response_model=InvoiceOut, status_code=status.HTTP_201_CREATED)
async def issue_invoice(
    body: InvoiceCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> InvoiceOut:
    school_id = active_school_id(principal)
    title = body.title
    amount = body.amount
    due_date = body.due_date
    # Issuing from a fee item copies its title/amount/due_date when not overridden.
    if body.fee_item_id:
        item = await FeeItemRepository(db).get(body.fee_item_id)
        if item is None:
            raise NotFoundError("Fee item not found")
        title = title or item.name
        amount = amount if amount is not None else item.amount
        due_date = due_date or item.due_date
    if not title or amount is None:
        raise AppError("Provide a fee_item_id, or both a title and amount")

    row = await InvoiceRepository(db).create(
        school_id=school_id,
        recipient_user_id=body.recipient_user_id
        or await _bill_to(db, body.student_id, principal.user_id),
        student_id=body.student_id,
        student_name=body.student_name,
        fee_item_id=body.fee_item_id,
        title=title,
        amount=amount,
        # A one-off invoice has no lines, so its subtotal is its amount. Kept
        # consistent so the invoice document and the summary do not have to know
        # which kind of invoice they are rendering.
        subtotal=amount,
        due_date=due_date,
        issued_on=date.today(),
        # The school's own invoice series (master spec §27), allocated under the
        # counter row's lock.
        invoice_no=await numbering.allocate(db, school_id=school_id, doc_type="invoice"),
        issued_by=principal.user_id,
    )
    return InvoiceOut.model_validate(_ser(row))


@router.get("/invoices", response_model=Page[InvoiceOut])
async def list_invoices(
    pg: PaginationParams = Depends(),
    status_filter: str | None = None,
    student_id: uuid.UUID | None = None,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[InvoiceOut]:
    stmt = select(Invoice)
    # Managers see every invoice; everyone else sees only what is theirs —
    # billed to them, or about a student of theirs. See _billable_student_ids.
    if not _can_manage(principal):
        mine = await billable_student_ids(principal, db)
        scope = Invoice.recipient_user_id == principal.user_id
        if mine:
            scope = or_(scope, Invoice.student_id.in_(mine))
        stmt = stmt.where(scope)
    if status_filter:
        stmt = stmt.where(Invoice.status == status_filter)
    if student_id:
        stmt = stmt.where(Invoice.student_id == student_id)
    # `id` breaks ties, or LIMIT/OFFSET paging is not stable: a school's invoices
    # are raised in bulk and share a created_at to the microsecond (409 rows over
    # 23 distinct timestamps here), so Postgres was free to return a tied row on
    # two pages and another on none. Reading every page — which is what the
    # Reports exports do — then silently dropped students who owed money.
    ordered = stmt.order_by(Invoice.created_at.desc(), Invoice.id)
    rows = list((await db.execute(ordered.limit(pg.limit).offset(pg.offset))).scalars())
    total = len((await db.execute(stmt)).scalars().all())
    return Page.create([InvoiceOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.get("/invoices/me", response_model=Page[InvoiceOut])
async def my_invoices(
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[InvoiceOut]:
    # Same widening as list_invoices: "mine" means billed to me OR about a
    # student of mine, otherwise a pupil's own fee history is invisible to them.
    mine = await billable_student_ids(principal, db)
    scope = Invoice.recipient_user_id == principal.user_id
    if mine:
        scope = or_(scope, Invoice.student_id.in_(mine))
    stmt = select(Invoice).where(scope).order_by(Invoice.created_at.desc(), Invoice.id)
    rows = list((await db.execute(stmt.limit(pg.limit).offset(pg.offset))).scalars())
    total = len((await db.execute(stmt)).scalars().all())
    return Page.create([InvoiceOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.get("/invoices/{invoice_id}", response_model=InvoiceOut)
async def get_invoice(
    invoice_id: str,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> InvoiceOut:
    row = await InvoiceRepository(db).get(invoice_id)
    if row is None:
        raise NotFoundError("Invoice not found")
    # Widened for the same reason as the payment guards: an invoice about this
    # caller's own student is theirs to read, even when the school addressed it
    # to the bursar. Resolved from the caller's user id; no request id trusted.
    if not await may_see_invoice(row, principal, db):
        raise ForbiddenError("Not your invoice")
    return InvoiceOut.model_validate(_ser(row))


@router.patch("/invoices/{invoice_id}/cancel", response_model=InvoiceOut)
async def cancel_invoice(
    invoice_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> InvoiceOut:
    repo = InvoiceRepository(db)
    row = await repo.get(invoice_id)
    if row is None:
        raise NotFoundError("Invoice not found")
    if row.status == "paid":
        raise AppError("A fully paid invoice cannot be cancelled")
    # Money has been received against it: cancelling would leave that payment on
    # a void bill, counted nowhere. Revert the receipt (or refund it) first.
    if (row.amount_paid or 0) > 0:
        raise AppError(
            "This invoice has payments against it. Revert or refund them first, then cancel it."
        )
    await repo.update(row, status="cancelled")
    return InvoiceOut.model_validate(_ser(row))


@router.post("/invoices/{invoice_id}/discount", response_model=InvoiceOut)
async def discount_invoice(
    invoice_id: str,
    body: InvoiceDiscountIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> InvoiceOut:
    """Reduce what is owed on an invoice. Capped at the outstanding balance so a
    discount can never turn a bill negative or undo money already collected."""
    repo = InvoiceRepository(db)
    row = await repo.get(invoice_id)
    if row is None:
        raise NotFoundError("Invoice not found")
    if row.status in ("paid", "cancelled"):
        raise AppError(f"Invoice is already {row.status}")
    balance = Decimal(row.amount) - Decimal(row.amount_paid)
    if body.amount is None and body.percent is None:
        raise AppError("Provide a discount amount or a percentage")
    cut = body.amount if body.amount is not None else (balance * Decimal(body.percent) / Decimal(100))
    cut = Decimal(cut).quantize(Decimal("0.01"))
    if cut > balance:
        raise AppError(f"Discount exceeds the outstanding balance of {balance}")
    new_amount = Decimal(row.amount) - cut
    await repo.update(
        row, amount=new_amount, discount=Decimal(row.discount or 0) + cut,
        status=_status_for(new_amount, Decimal(row.amount_paid)),
    )
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id,
                       action="fee.discount", entity_type="invoice", entity_id=row.id,
                       summary=f"Discount ₹{cut} on '{row.title}'" + (f" — {body.reason}" if body.reason else ""))
    return InvoiceOut.model_validate(_ser(row))


@router.post("/invoices/{invoice_id}/fine", response_model=InvoiceOut)
async def fine_invoice(
    invoice_id: str,
    body: InvoiceFineIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> InvoiceOut:
    """Add a late fine to an open invoice — the payable goes up by the fine."""
    repo = InvoiceRepository(db)
    row = await repo.get(invoice_id)
    if row is None:
        raise NotFoundError("Invoice not found")
    if row.status in ("paid", "cancelled"):
        raise AppError(f"Invoice is already {row.status}")
    add = Decimal(body.amount).quantize(Decimal("0.01"))
    new_amount = Decimal(row.amount) + add
    await repo.update(
        row, amount=new_amount, fine=Decimal(row.fine or 0) + add,
        status=_status_for(new_amount, Decimal(row.amount_paid)),
    )
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id,
                       action="fee.fine", entity_type="invoice", entity_id=row.id,
                       summary=f"Late fine ₹{add} on '{row.title}'" + (f" — {body.reason}" if body.reason else ""))
    return InvoiceOut.model_validate(_ser(row))


# --------------------------------------------------------------------------- #
# Transactions (receipt reports) — every payment with its invoice/student
# --------------------------------------------------------------------------- #
@router.get("/transactions", response_model=Page[TransactionOut])
async def list_transactions(
    pg: PaginationParams = Depends(),
    date_from: date | None = None,
    date_to: date | None = None,
    student_id: uuid.UUID | None = None,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[TransactionOut]:
    stmt = (
        select(Payment, Invoice)
        .join(Invoice, Invoice.id == Payment.invoice_id)
        .where(Payment.status == "success")
    )
    if date_from:
        stmt = stmt.where(func.date(Payment.created_at) >= date_from)
    if date_to:
        stmt = stmt.where(func.date(Payment.created_at) <= date_to)
    if student_id:
        stmt = stmt.where(Invoice.student_id == student_id)
    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = (await db.execute(
        stmt.order_by(Payment.created_at.desc(), Payment.id).limit(pg.limit).offset(pg.offset)
    )).all()
    items = [
        TransactionOut(
            id=str(p.id), receipt_no=receipt_no(p), invoice_id=str(inv.id),
            invoice_title=inv.title, student_id=str(inv.student_id) if inv.student_id else None,
            student_name=inv.student_name, amount=p.amount, method=p.method, reference=p.reference,
            status=p.status, paid_by=str(p.paid_by) if p.paid_by else None, created_at=p.created_at,
        )
        for p, inv in rows
    ]
    return Page.create(items, total=total, params=pg)


# --------------------------------------------------------------------------- #
# Collection summary (manager dashboard)
# --------------------------------------------------------------------------- #
@router.get("/summary", response_model=CollectionSummary)
async def collection_summary(
    student_id: uuid.UUID | None = None,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CollectionSummary:
    """Billed / collected / outstanding — school-wide, or for ONE student with
    ``?student_id=``. The Student-360 asked per student and was answered with the
    whole school's outstanding, so every learner carried the same seven-figure
    "fees due" and all 361 were flagged."""
    live = Invoice.status != "cancelled"
    if student_id is not None:
        live = and_(live, Invoice.student_id == student_id)
    billed = await db.scalar(select(func.coalesce(func.sum(Invoice.amount), 0)).where(live))
    collected = await db.scalar(
        select(func.coalesce(func.sum(Invoice.amount_paid), 0)).where(live)
    )
    count = await db.scalar(select(func.count()).select_from(Invoice).where(live))
    # One grouped query rather than a count per status: the caller needs the
    # whole split, and a screen that shows "13 unpaid" while its own Unpaid
    # filter returns 52 rows is worse than showing nothing.
    #
    # Narrowed to the same student as the totals above, or a single student's
    # summary would pair their own outstanding with the whole school's counts.
    # Not narrowed by ``live``: cancelled invoices are counted on purpose.
    status_q = select(Invoice.status, func.count()).group_by(Invoice.status)
    if student_id is not None:
        status_q = status_q.where(Invoice.student_id == student_id)
    by_status = {str(status_value): int(n) for status_value, n in (await db.execute(status_q)).all()}
    billed = Decimal(billed or 0)
    collected = Decimal(collected or 0)
    # fee_engine.payment_status also gives "overdue" (unpaid past its date) and,
    # for a settled bill with money handed back, "refunded" / "partially_refunded".
    # Leaving those out made the counts not add up to the invoices they describe.
    unpaid = by_status.get("unpaid", 0) + by_status.get("pending", 0) + by_status.get("overdue", 0)
    partial = by_status.get("partial", 0)
    settled = by_status.get("paid", 0) + by_status.get("partially_refunded", 0) + by_status.get("refunded", 0)
    return CollectionSummary(
        invoices=int(count or 0),
        total_billed=billed,
        total_collected=collected,
        outstanding=billed - collected,
        paid_count=settled,
        pending_count=partial + unpaid,
        partial_count=partial,
        unpaid_count=unpaid,
        cancelled_count=by_status.get("cancelled", 0),
        collection_rate_pct=(
            round(100.0 * float(collected) / float(billed), 1) if billed else 0.0
        ),
    )
