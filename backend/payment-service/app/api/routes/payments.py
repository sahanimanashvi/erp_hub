"""Payments against invoices.

Two ways money is recorded, both funnelling through ``_apply_payment`` so the
invoice status, transaction row and ``fee.paid`` event are identical either way:

* Manual — a manager records a cash/cheque/bank payment via ``/pay``.
* Online — a parent pays through the gateway: ``/create-order`` opens a Razorpay
  order, the browser completes checkout, then ``/verify`` (signature-checked)
  records it. A Razorpay ``/webhooks/razorpay`` call is the belt-and-braces
  source of truth if the browser never comes back. See app/gateway.py.

Idempotency: online payments are keyed on the gateway payment id (stored in
``reference``); a repeat verify or a webhook that races the callback returns the
existing payment instead of double-charging the invoice.
"""

from __future__ import annotations

import asyncio
from decimal import Decimal

from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, Header, Query, Request, status
from pydantic import BaseModel
from skolar_common import numbering, system_sms, upi
from skolar_common.audit import record_audit
from skolar_common.events import EventEnvelope, EventType, publish_event
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError
from skolar_common.notification_templates import render_event
from skolar_common.notify import notify_users
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import gateway
from app.api.deps import active_school_id, get_tenant_db, require, system_session
from app.api.scope import may_see_invoice
from app.api.serialize import orm_to_dict as _ser, receipt_no
from app.models import Invoice, Payment
from app.repositories import InvoiceRepository, PaymentRepository
from app.schemas import OrderOut, PaymentCreate, PaymentOut, ReceiptOut, VerifyIn

router = APIRouter(prefix="/api/payments", tags=["payments"])

_pay = require(Permission.FEE_PAY)
_read = require(Permission.FEE_READ)
_manage = require(Permission.FEE_MANAGE)



class OnlinePaymentUnavailable(AppError):
    status_code = status.HTTP_409_CONFLICT
    code = "online_payment_unavailable"


UNAVAILABLE = ("Online payment isn't set up for this school yet. Please pay at the school office; "
               "the receipt will appear here once it is recorded.")


async def _school_mode(db: AsyncSession, principal: Principal) -> str | None:
    """How this school can take a payment online: "live", "demo" or None."""
    sid = active_school_id(principal)
    slug = await db.scalar(text("SELECT slug FROM schools WHERE id = CAST(:s AS uuid)"), {"s": sid})
    return gateway.online_mode(school_id=str(sid) if sid else None, school_slug=slug)


def _status_for(amount: Decimal, paid: Decimal) -> str:
    if paid >= amount:
        return "paid"
    if paid > 0:
        return "partial"
    return "pending"


async def _existing_by_reference(db: AsyncSession, invoice_id: str, reference: str) -> Payment | None:
    """A prior payment with this gateway reference — the idempotency guard."""
    if not reference:
        return None
    row = await db.execute(
        select(Payment).where(Payment.invoice_id == invoice_id, Payment.reference == reference)
    )
    return row.scalars().first()


async def _apply_payment(
    db: AsyncSession,
    *,
    invoice: Invoice,
    amount: Decimal,
    method: str,
    reference: str | None,
    school_id: str,
    paid_by: str | None,
) -> Payment:
    """Record a payment and roll the invoice forward. The single place invoice
    status changes, so manual and online payments can never diverge."""
    payment = await PaymentRepository(db).create(
        school_id=school_id,
        invoice_id=str(invoice.id),
        amount=amount,
        method=method,
        reference=reference,
        status="success",
        paid_by=paid_by,
        # The school's own receipt series (master spec §27), allocated under the
        # counter row's lock so two desks taking money in the same second cannot
        # hand out the same receipt number.
        receipt_no=await numbering.allocate(db, school_id=school_id, doc_type="receipt"),
        paid_on=date.today(),
    )
    new_paid = Decimal(invoice.amount_paid) + Decimal(amount)
    await InvoiceRepository(db).update(
        invoice, amount_paid=new_paid, status=_status_for(Decimal(invoice.amount), new_paid)
    )

    # The receipt number goes into the trail: the audit log is one of the four
    # places a collected fee has to reconcile (with the fee dashboard, the
    # receipt report and the parent portal), and "₹1200 on 'Term 1 Tuition'"
    # alone cannot be matched to a receipt when a family pays twice in a day.
    await record_audit(db, school_id=school_id, actor_user_id=paid_by,
                       action="fee.pay", entity_type="invoice", entity_id=invoice.id,
                       summary=f"Receipt {receipt_no(payment)} — paid ₹{amount} ({method}) "
                               f"on '{getattr(invoice, 'title', 'fees')}'")

    # Tell the family the money arrived, worded by the school where it has set
    # "Fee Received" (master spec §31). Nothing told them before: a parent paid at
    # the counter and the only confirmation was the paper receipt in their hand,
    # so a payment made by somebody else in the family was invisible to them.
    await _notify_payment(db, invoice=invoice, payment=payment, amount=amount,
                          new_paid=new_paid, school_id=school_id, actor_id=paid_by)

    # Emit fee.paid for the unified data layer (feeds the Student-360 fee status).
    if invoice.student_id:
        outstanding = float(Decimal(invoice.amount) - new_paid)
        try:
            await asyncio.to_thread(
                publish_event,
                EventEnvelope(
                    type=EventType.FEE_PAID,
                    school_id=str(school_id),
                    student_id=str(invoice.student_id),
                    actor_id=paid_by,
                    payload={
                        "invoice_id": str(invoice.id),
                        "amount": float(amount),
                        "amount_paid": float(new_paid),
                        "outstanding": outstanding,
                    },
                ),
            )
        except Exception:  # noqa: BLE001 — the bus must never break payments
            pass
    return payment



async def _notify_payment(
    db: AsyncSession,
    *,
    invoice: Invoice,
    payment: Payment,
    amount: Decimal,
    new_paid: Decimal,
    school_id,
    actor_id,
) -> None:
    """Ring the payer, the student and their guardians that a payment landed.

    Never raises: notify_users runs in a SAVEPOINT and swallows its own failures,
    so a family that cannot be reached does not cost the school the payment.
    """
    recipients: set[str] = set()
    if invoice.recipient_user_id:
        recipients.add(str(invoice.recipient_user_id))
    student_name = invoice.student_name or ""
    if invoice.student_id:
        row = (await db.execute(text(
            "SELECT user_id, first_name, last_name FROM students WHERE id = :s"
        ), {"s": str(invoice.student_id)})).first()
        if row:
            if row.user_id:
                recipients.add(str(row.user_id))
            student_name = student_name or f"{row.first_name or ''} {row.last_name or ''}".strip()
        for g in (await db.execute(text(
            "SELECT g.user_id FROM guardians g "
            "JOIN student_guardians sg ON sg.guardian_id = g.id "
            "WHERE sg.student_id = :s AND g.user_id IS NOT NULL"
        ), {"s": str(invoice.student_id)})).all():
            recipients.add(str(g.user_id))
    if not recipients:
        return
    balance = Decimal(invoice.amount) - Decimal(new_paid)
    values = {
        "student_name": student_name or "your ward",
        "amount_paid": f"₹{amount:.0f}",
        "receipt_no": receipt_no(payment),
        "balance": f"₹{balance:.0f}",
        "school_name": "",
        "invoice_title": invoice.title,
    }
    title, body = await render_event(
        db, "fee_received",
        fallback_subject=f"Payment received: ₹{amount:.0f}",
        fallback_body=(
            f"Receipt {receipt_no(payment)} for '{invoice.title}'. "
            + (f"₹{balance:.0f} is still outstanding." if balance > 0 else "Nothing is outstanding.")
        ),
        values=values,
    )
    # The SMS follows Setup > System SMS Template "Fee Payment" when the school
    # has one (its wording and DLT id; sheet round 10, BUG-43).
    await notify_users(
        db, school_id=school_id, user_ids=list(recipients), kind="payment",
        title=title, body=body, reference_id=invoice.id, exclude=actor_id,
        sms_event=system_sms.FEE_PAYMENT, sms_values=values,
    )


async def _guard_payable(
    invoice: Invoice | None, principal: Principal, db: AsyncSession
) -> Invoice:
    """The invoice this caller is allowed to pay, or an error saying why not.

    This used to test ``recipient_user_id == me`` and nothing else, which is the
    same too-narrow rule that once made every invoice invisible to parents (see
    app/api/scope.py). Listing was widened to "billed to me OR about a student
    of mine"; paying was not. The result was a parent who could see their
    child's invoice on the Fees page, press Pay, and get a 403 — because the
    school issues invoices with the bursar as recipient, not the parent.

    ``may_see_invoice`` resolves everything from the caller's own user id; no id
    from the request is trusted, so widening this does not let anyone pay a
    stranger's bill.
    """
    if invoice is None:
        raise NotFoundError("Invoice not found")
    if not await may_see_invoice(invoice, principal, db):
        raise ForbiddenError("Not your invoice")
    if invoice.status in ("paid", "cancelled"):
        raise AppError(f"Invoice is already {invoice.status}")
    return invoice


# ---- the school's UPI ID: is it real, and whose is it ----------------------
class VpaIn(BaseModel):
    vpa: str


@router.get("/vpa/check-available")
async def vpa_check_available(_: Principal = Depends(_manage)) -> dict:
    """How Fee Settings' Verify VPA checks a UPI ID. ``available``: through
    Razorpay with its keys set, which says whether the ID is active and whose it
    is. Without Razorpay, Verify VPA still checks the ID's shape and that its
    handle is a UPI app's or bank's (``format_check``), and says only that."""
    return {"available": gateway.can_validate_vpa(), "format_check": True}


@router.post("/vpa/validate")
async def vpa_validate(body: VpaIn, _: Principal = Depends(_manage)) -> dict:
    """Verify VPA on Fee Settings (Principal BUG-71).

    Always: the shape name@handle and a handle a UPI app or bank issues
    (skolar_common.upi), so a typo such as @okaxix is caught before it is saved.
    With Razorpay: Razorpay is asked whether the ID is active and whose it is, so
    the office can see it pays the school and not someone else.

    ``checked`` says which: "razorpay" (``valid`` = active), or "format"
    (``valid`` = well formed with a known handle; nobody was asked whether the
    account exists, and the screen says so).
    """
    shape = upi.check_vpa(body.vpa)
    if not upi.VPA_SHAPE.fullmatch(shape.vpa):
        raise AppError("That does not look like a UPI ID (name@bank), e.g. schoolname@okaxis.")
    out = {
        "vpa": shape.vpa, "handle": shape.handle, "provider": shape.provider, "problem": shape.problem,
    }
    if not gateway.can_validate_vpa():
        return {**out, "valid": shape.ok, "customer_name": None, "checked": "format"}
    try:
        res = await gateway.validate_vpa(shape.vpa)
    except Exception as e:  # noqa: BLE001 - Razorpay unreachable or refusing our keys
        raise AppError("Razorpay could not be reached to check the UPI ID. Try again in a minute.") from e
    return {
        **out, "vpa": res.vpa, "valid": res.valid and shape.ok, "customer_name": res.customer_name,
        "checked": "razorpay", "active": res.valid,
    }


# ---- manual (manager-recorded) payment ------------------------------------
@router.post("/invoices/{invoice_id}/pay", response_model=PaymentOut,
             status_code=status.HTTP_201_CREATED)
async def pay_invoice(
    invoice_id: str,
    body: PaymentCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> PaymentOut:
    """Record money the school took at the counter (cash, cheque, UPI, card, bank).

    Fee managers only. It was FEE_PAY, which parents and students hold, so a
    parent could post ``{"method": "cash"}`` against their own child's bill and
    get a real receipt with no money received. Families pay through the gateway
    (create-order + verify), which checks the payment with the provider.
    """
    invoice = await _guard_payable(await InvoiceRepository(db).get(invoice_id), principal, db)
    balance = Decimal(invoice.amount) - Decimal(invoice.amount_paid)
    if body.amount > balance:
        raise AppError(f"Amount exceeds the outstanding balance of {balance}")
    payment = await _apply_payment(
        db, invoice=invoice, amount=body.amount, method=body.method, reference=body.reference,
        school_id=active_school_id(principal), paid_by=principal.user_id,
    )
    return PaymentOut.model_validate(_ser(payment))


# ---- online payment: is it available here? --------------------------------
@router.get("/online-status")
async def online_status(
    principal: Principal = Depends(_pay),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Whether a family can pay online at this school, and how: the Fees page
    shows Pay only when it can, and says so plainly when it cannot."""
    mode = await _school_mode(db, principal)
    return {"available": mode is not None, "mode": mode, "message": None if mode else UNAVAILABLE}


# ---- online payment: open a gateway order ---------------------------------
@router.post("/invoices/{invoice_id}/create-order", response_model=OrderOut,
             status_code=status.HTTP_201_CREATED)
async def create_order(
    invoice_id: str,
    principal: Principal = Depends(_pay),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OrderOut:
    invoice = await _guard_payable(await InvoiceRepository(db).get(invoice_id), principal, db)
    balance = Decimal(invoice.amount) - Decimal(invoice.amount_paid)
    if balance <= 0:
        raise AppError("Nothing left to pay on this invoice")
    # No order unless real money can move, or this is a school allowed to
    # simulate (development, the demo). The simulated provider used to run in
    # production by default and mark real bills paid.
    if await _school_mode(db, principal) is None:
        raise OnlinePaymentUnavailable(UNAVAILABLE)
    order = await gateway.create_order(
        amount=balance, receipt=str(invoice.id),
        notes={"invoice_id": str(invoice.id), "school_id": active_school_id(principal)},
    )
    # The checkout is headed with the family's own school, never a fixed name.
    school_name = await db.scalar(
        text("SELECT name FROM schools WHERE id = CAST(:s AS uuid)"), {"s": active_school_id(principal)}
    )
    return OrderOut(
        provider=order.provider, order_id=order.order_id, amount=order.amount_paise,
        currency=order.currency, key_id=order.key_id, invoice_id=str(invoice.id),
        name=school_name or "School fees", description=invoice.title or "School fees",
    )


# ---- online payment: verify the checkout result ---------------------------
@router.post("/invoices/{invoice_id}/verify", response_model=PaymentOut)
async def verify_payment(
    invoice_id: str,
    body: VerifyIn,
    principal: Principal = Depends(_pay),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> PaymentOut:
    invoice = await InvoiceRepository(db).get(invoice_id)
    if invoice is None:
        raise NotFoundError("Invoice not found")
    # Same widening as _guard_payable: a parent verifying the payment they just
    # made must not be refused because the invoice names the bursar as payer.
    if not await may_see_invoice(invoice, principal, db):
        raise ForbiddenError("Not your invoice")

    reference = body.payment_id or body.order_id
    # A webhook (or a double-tap) may have already recorded this one.
    existing = await _existing_by_reference(db, invoice_id, reference)
    if existing is not None:
        return PaymentOut.model_validate(_ser(existing))
    if invoice.status in ("paid", "cancelled"):
        raise AppError(f"Invoice is already {invoice.status}")

    # The simulated provider's "success" proves nothing: it is believed only
    # where simulating is allowed, never for a real school in production.
    if not gateway.live_ready() and await _school_mode(db, principal) != "demo":
        raise OnlinePaymentUnavailable(UNAVAILABLE)

    if not gateway.verify_checkout(
        order_id=body.order_id, payment_id=body.payment_id or "", signature=body.signature or ""
    ):
        raise ForbiddenError("Payment signature verification failed")

    balance = Decimal(invoice.amount) - Decimal(invoice.amount_paid)
    payment = await _apply_payment(
        db, invoice=invoice, amount=balance, method="online", reference=reference,
        school_id=active_school_id(principal), paid_by=principal.user_id,
    )
    return PaymentOut.model_validate(_ser(payment))


# ---- online payment: gateway webhook (server-to-server, no principal) ------
@router.post("/webhooks/razorpay", status_code=status.HTTP_200_OK)
async def razorpay_webhook(
    request: Request,
    x_razorpay_signature: str = Header(default=""),
) -> dict:
    raw = await request.body()
    if not gateway.verify_webhook(raw_body=raw, signature=x_razorpay_signature):
        raise ForbiddenError("Invalid webhook signature")
    evt = gateway.parse_webhook(raw)
    if evt["event"] != "payment.captured" or not evt["invoice_id"]:
        return {"ok": True, "ignored": evt["event"]}

    async with system_session() as db:
        invoice = await InvoiceRepository(db).get(evt["invoice_id"])
        if invoice is None or invoice.status in ("paid", "cancelled"):
            return {"ok": True}
        if await _existing_by_reference(db, evt["invoice_id"], evt["payment_id"]):
            return {"ok": True, "duplicate": True}
        balance = Decimal(invoice.amount) - Decimal(invoice.amount_paid)
        pay_amount = min(balance, evt["amount"]) if evt["amount"] > 0 else balance
        await _apply_payment(
            db, invoice=invoice, amount=pay_amount, method="online",
            reference=evt["payment_id"], school_id=str(invoice.school_id), paid_by=None,
        )
    return {"ok": True}


# ---- payment history for an invoice ---------------------------------------
@router.get("/invoices/{invoice_id}/payments", response_model=Page[PaymentOut])
async def invoice_payments(
    invoice_id: str,
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[PaymentOut]:
    invoice = await InvoiceRepository(db).get(invoice_id)
    if invoice is None:
        raise NotFoundError("Invoice not found")
    # Billed to me, or about a student of mine. Recipient alone hid a pupil's
    # own payment history from them — see app/api/scope.py.
    if not await may_see_invoice(invoice, principal, db):
        raise ForbiddenError("Not your invoice")
    rows, total = await PaymentRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, order_by=Payment.created_at.desc(), invoice_id=invoice_id
    )
    return Page.create([PaymentOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


# ---- receipts: every payment across invoices (manager reports) ------------
def _receipt(p: Payment, inv: Invoice | None) -> ReceiptOut:
    d = _ser(p)
    if inv is not None:
        d.update(
            student_id=str(inv.student_id) if inv.student_id else None,
            student_name=inv.student_name,
            invoice_title=inv.title,
            invoice_status=inv.status,
            fee_item_id=str(inv.fee_item_id) if inv.fee_item_id else None,
        )
    return ReceiptOut.model_validate(d)


@router.get("/payments", response_model=Page[ReceiptOut])
async def list_payments(
    pg: PaginationParams = Depends(),
    start: date | None = Query(None, description="Earliest payment date (inclusive)"),
    end: date | None = Query(None, description="Latest payment date (inclusive)"),
    student_id: str | None = None,
    status_filter: str | None = Query(None, description="success | reverted"),
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[ReceiptOut]:
    """The receipt ledger — payments joined with their invoice, newest first.

    Until now payments could only be read one invoice at a time, so the Reports
    module's receipt exports (PDF / Excel, per date range or per student) and the
    Receipt Revert Report had nothing to read and were stubs. Managers only: this
    is every family's payment history.
    """
    stmt = select(Payment, Invoice).join(Invoice, Invoice.id == Payment.invoice_id)
    if start is not None:
        stmt = stmt.where(Payment.created_at >= datetime.combine(start, time.min))
    if end is not None:
        stmt = stmt.where(Payment.created_at < datetime.combine(end + timedelta(days=1), time.min))
    if student_id:
        stmt = stmt.where(Invoice.student_id == student_id)
    if status_filter:
        stmt = stmt.where(Payment.status == status_filter)
    total = len((await db.execute(stmt)).all())
    rows = (await db.execute(
        # `id` breaks ties so LIMIT/OFFSET paging is stable — seeded receipts
        # share a created_at, and a caller reading every page would otherwise see
        # one receipt twice and another not at all.
        stmt.order_by(Payment.created_at.desc(), Payment.id).limit(pg.limit).offset(pg.offset)
    )).all()
    return Page.create([_receipt(p, inv) for p, inv in rows], total=total, params=pg)


# ---- revert a receipt -------------------------------------------------------
@router.post("/payments/{payment_id}/revert", response_model=ReceiptOut)
async def revert_payment(
    payment_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ReceiptOut:
    """Cancel a recorded receipt: the payment is marked ``reverted`` and its
    amount is taken back off the invoice, which drops to partial/pending again.

    The row is kept (not deleted) so the Receipt Revert Report can list what was
    reverted, when (``updated_at``) and for how much. Idempotent: reverting a
    reverted receipt is a no-op. Managers only — this undoes money received."""
    payment = await PaymentRepository(db).get(payment_id)
    if payment is None:
        raise NotFoundError("Receipt not found")
    invoice = await InvoiceRepository(db).get(str(payment.invoice_id))
    if invoice is None:
        raise NotFoundError("Invoice not found")
    if payment.status == "reverted":
        return _receipt(payment, invoice)
    if payment.status != "success":
        raise AppError(f"Only a successful receipt can be reverted (this one is {payment.status})")

    new_paid = max(Decimal(invoice.amount_paid) - Decimal(payment.amount), Decimal(0))
    await PaymentRepository(db).update(payment, status="reverted")
    if invoice.status != "cancelled":
        await InvoiceRepository(db).update(
            invoice, amount_paid=new_paid, status=_status_for(Decimal(invoice.amount), new_paid)
        )
    else:
        await InvoiceRepository(db).update(invoice, amount_paid=new_paid)
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id,
                       action="fee.revert", entity_type="payment", entity_id=payment.id,
                       summary=f"Reverted receipt of ₹{payment.amount} ({payment.method}) on '{invoice.title}'")
    await db.refresh(payment)
    return _receipt(payment, invoice)


# ---- fee reminders --------------------------------------------------------
class RemindIn(BaseModel):
    invoice_ids: list[str] = []


# Setup → Notification Templates stores the school's event templates as one
# document, and skolar_common.notification_templates is the one place that reads
# it — this file used to hold its own copy of that logic, which is why the fee
# reminder was the only event whose wording a school could actually change. The
# defaults below are the wording the reminder had before that screen could save
# anything, so a school that has never edited its templates sees no change.
_FEE_TITLE_DEFAULT = "Fee reminder"
_FEE_BODY_DEFAULT = (
    "{amount_due} is outstanding on '{invoice_title}'. "
    "Please pay at your earliest convenience."
)


@router.post("/reminders")
async def send_reminders(
    body: RemindIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Notify each unpaid invoice's student + guardians about the outstanding
    balance — a fee reminder that lands on their notification bell.

    Fee managers only: with FEE_PAY a parent could send reminders (and SMS) to
    any family by posting their invoice ids, as nothing checked ownership."""
    school_id = active_school_id(principal)
    school_row = (await db.execute(text(
        "SELECT name FROM schools WHERE id = :s"), {"s": str(school_id)})).first()
    school_name = school_row.name if school_row else "your school"
    sent = 0
    for inv_id in body.invoice_ids[:500]:
        inv = await InvoiceRepository(db).get(inv_id)
        if inv is None or inv.status in ("paid", "cancelled"):
            continue
        balance = Decimal(inv.amount) - Decimal(inv.amount_paid)
        recips: set[str] = set()
        student_name = ""
        if inv.recipient_user_id:
            recips.add(str(inv.recipient_user_id))
        if inv.student_id:
            srow = (await db.execute(
                text("SELECT user_id, first_name, last_name FROM students WHERE id = :s"),
                {"s": str(inv.student_id)},
            )).first()
            if srow and srow.user_id:
                recips.add(str(srow.user_id))
            if srow:
                student_name = f"{srow.first_name or ''} {srow.last_name or ''}".strip()
            grows = (await db.execute(text(
                "SELECT g.user_id FROM guardians g JOIN student_guardians sg ON sg.guardian_id = g.id "
                "WHERE sg.student_id = :s AND g.user_id IS NOT NULL"
            ), {"s": str(inv.student_id)})).all()
            for g in grows:
                recips.add(str(g.user_id))
        title, message = await render_event(
            db, "fee_due_reminder",
            fallback_subject=_FEE_TITLE_DEFAULT,
            fallback_body=_FEE_BODY_DEFAULT,
            values={
                "student_name": student_name or "your ward",
                "amount_due": f"₹{balance:.0f}",
                "due_date": inv.due_date.isoformat() if inv.due_date else "",
                "school_name": school_name,
                "invoice_title": inv.title,
                "invoice_no": inv.invoice_no or "",
            },
        )
        sent += await notify_users(
            db, school_id=school_id, user_ids=list(recips), kind="fee",
            title=title, body=message,
            reference_id=inv.id, exclude=principal.user_id,
        )
    return {"reminders_sent": sent}
