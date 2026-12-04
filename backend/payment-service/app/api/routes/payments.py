"""Payments against invoices.

Two ways money is recorded, both funnelling through ``_apply_payment`` so the
invoice status, transaction row and ``fee.paid`` event are identical either way:

* Manual — a manager records a cash/cheque/bank payment via ``/pay``.
* Online — a parent pays through the gateway: ``/create-order`` opens a Razorpay
  order, the browser completes checkout, then ``/verify`` (signature-checked)
  records it. A Razorpay ``/webhooks/razorpay`` call is the belt-and-braces
  source of truth if the browser never comes back. See app/gateway.py.

Binding: ``/create-order`` records the order (``payment_orders``) with the
invoice, school and amount it was opened for. ``/verify`` and the webhook credit
a payment only against that order — so a valid (order, payment, signature)
triple from one small payment cannot be replayed to settle some other invoice —
and only for the order's amount, which Razorpay itself must confirm.

Idempotency: both paths go through ``_apply_gateway_payment``, which locks the
invoice row, then the order row, and credits an order once. Online payments are
keyed on (school, gateway, gateway payment id), unique in the database
(0009_gateway_orders), so a repeat verify or a webhook racing the callback
returns the existing payment instead of double-crediting the invoice.
"""

from __future__ import annotations

import asyncio
import logging
from decimal import Decimal

from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, Header, Query, Request, status
from pydantic import BaseModel, Field
from skolar_common import numbering, system_sms, upi
from skolar_common.audit import record_audit
from skolar_common.events import EventEnvelope, EventType, publish_event
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError
from skolar_common.notification_templates import render_event
from skolar_common.notify import notify_users
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import gateway
from app.api.deps import active_school_id, get_tenant_db, require, system_session
from app.api.scope import may_see_invoice
from app.api.serialize import orm_to_dict as _ser, receipt_no
from app.models import Invoice, Payment, PaymentOrder
from app.repositories import InvoiceRepository, PaymentRepository
from app.schemas import OrderOut, PaymentCreate, PaymentOut, ReceiptOut, VerifyIn

router = APIRouter(prefix="/api/payments", tags=["payments"])

log = logging.getLogger(__name__)

_pay = require(Permission.FEE_PAY)
_read = require(Permission.FEE_READ)
_manage = require(Permission.FEE_MANAGE)



class OnlinePaymentUnavailable(AppError):
    status_code = status.HTTP_409_CONFLICT
    code = "online_payment_unavailable"


class PaymentNotApplicable(AppError):
    """The invoice cannot take this gateway payment (cancelled, or already settled)."""
    status_code = status.HTTP_409_CONFLICT
    code = "payment_not_applicable"


class GatewayUnconfirmed(AppError):
    """Razorpay could not be asked about the payment just now."""
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    code = "gateway_unconfirmed"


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


async def _lock_invoice(db: AsyncSession, invoice_id, *, school_id=None) -> Invoice | None:
    """SELECT … FOR UPDATE: the invoice row, locked until this transaction ends,
    with its money re-read from the database (populate_existing overwrites a
    stale copy already in the session). Two payments on one bill — two desks, or
    a browser verify racing the gateway webhook — then apply one after the
    other, each to the balance the previous one left, instead of both reading
    the old balance."""
    await db.flush()  # never let the re-read overwrite a change not yet written
    stmt = (
        select(Invoice).where(Invoice.id == invoice_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if school_id is not None:
        stmt = stmt.where(Invoice.school_id == school_id)
    return (await db.execute(stmt)).scalars().first()


async def _order(db: AsyncSession, order_id: str, *, lock: bool = False) -> PaymentOrder | None:
    """The gateway order this server opened under ``order_id``, if it did."""
    if not order_id:
        return None
    stmt = select(PaymentOrder).where(PaymentOrder.order_id == order_id)
    if lock:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    return (await db.execute(stmt)).scalars().first()


async def _gateway_payment(db: AsyncSession, *, school_id, gateway_name: str, reference: str) -> Payment | None:
    """The payment already recorded for this gateway payment id, in this school
    — the same key as the unique index uq_payments_gateway_reference."""
    if not reference:
        return None
    return (await db.execute(
        select(Payment).where(
            Payment.school_id == school_id, Payment.gateway == gateway_name, Payment.reference == reference,
        )
    )).scalars().first()


async def _apply_payment(
    db: AsyncSession,
    *,
    invoice: Invoice,
    amount: Decimal,
    method: str,
    reference: str | None,
    school_id: str,
    paid_by: str | None,
    gateway_name: str | None = None,
) -> Payment:
    """Record a payment and roll the invoice forward. The single place invoice
    status changes, so manual and online payments can never diverge.

    The invoice row is locked (and re-read) first, so the new amount_paid is
    computed from the committed balance, not from a copy loaded before another
    payment landed."""
    locked = await _lock_invoice(db, invoice.id)
    if locked is None:
        raise NotFoundError("Invoice not found")
    invoice = locked
    payment = await PaymentRepository(db).create(
        school_id=school_id,
        invoice_id=str(invoice.id),
        amount=amount,
        method=method,
        reference=reference,
        gateway=gateway_name,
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


async def _apply_gateway_payment(
    db: AsyncSession,
    *,
    order: PaymentOrder,
    gateway_payment_id: str,
    paid_by: str | None,
) -> tuple[Payment, bool]:
    """The one way gateway money reaches an invoice: browser verify and webhook alike.

    Credits the ORDER's amount to the ORDER's invoice in the ORDER's school, at
    most once. Locks the invoice row, then the order row — always in that order,
    so a verify and a webhook for the same payment queue behind each other
    instead of deadlocking — and then:

    * this gateway payment is already recorded → that payment, nothing credited;
    * the order was already settled (by another attempt) → its payment, nothing
      credited;
    * otherwise the payment is recorded and the order marked paid.

    The unique index on (school_id, gateway, reference) is the backstop: should
    a concurrent writer still get there first, its row is returned. Returns
    (payment, created).
    """
    school_id = order.school_id
    invoice = await _lock_invoice(db, order.invoice_id, school_id=school_id)
    if invoice is None:
        raise NotFoundError("Invoice not found")
    order = await _order(db, order.order_id, lock=True) or order

    existing = await _gateway_payment(db, school_id=school_id, gateway_name=order.gateway,
                                      reference=gateway_payment_id)
    if existing is not None:
        return existing, False
    if order.status == "paid":
        settled = await PaymentRepository(db).get(order.payment_id) if order.payment_id else None
        if settled is not None:
            return settled, False
        raise PaymentNotApplicable("This payment order has already been settled")
    if invoice.status == "cancelled" or Decimal(invoice.amount) - Decimal(invoice.amount_paid) <= 0:
        raise PaymentNotApplicable(f"Invoice is already {invoice.status}")

    try:
        async with db.begin_nested():
            payment = await _apply_payment(
                db, invoice=invoice, amount=Decimal(order.amount), method="online",
                reference=gateway_payment_id, gateway_name=order.gateway,
                school_id=str(school_id), paid_by=paid_by,
            )
    except IntegrityError:
        existing = await _gateway_payment(db, school_id=school_id, gateway_name=order.gateway,
                                          reference=gateway_payment_id)
        if existing is None:
            raise
        return existing, False
    order.status = "paid"
    order.gateway_payment_id = gateway_payment_id
    order.payment_id = payment.id
    await db.flush()
    return payment, True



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
        # The webhook credits on an RLS-bypassing session: without the school
        # the template read could return another school's wording.
        school_id=school_id,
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
    # Lock the row and check the balance as it is NOW: a second desk (or an
    # online payment) may have taken money on this bill since it was loaded.
    invoice = await _guard_payable(await _lock_invoice(db, invoice.id), principal, db)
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
    school_id = active_school_id(principal)
    order = await gateway.create_order(
        amount=balance, receipt=str(invoice.id),
        notes={"invoice_id": str(invoice.id), "school_id": school_id},
    )
    # Remember what this order is FOR. /verify and the webhook credit a payment
    # only against this row: this invoice, this school, this amount, once.
    db.add(PaymentOrder(
        school_id=school_id, invoice_id=invoice.id, gateway=order.provider,
        order_id=order.order_id, amount=balance, amount_paise=order.amount_paise,
        currency=order.currency, status="created", created_by=principal.user_id,
    ))
    await db.flush()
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
    """Record the payment the browser says it just made — once Razorpay agrees.

    A valid (order_id, payment_id, signature) triple used to settle whichever
    invoice was in the URL, for that invoice's whole balance: one ₹1 payment
    could be replayed to mark every bill in the family paid. Now the payment is
    credited only if it was made on an order this server opened for THIS invoice
    in THIS school, for the order's amount, and Razorpay itself reports it
    captured for exactly that amount. A repeat returns the payment already
    recorded; nothing is ever credited twice.
    """
    school_id = active_school_id(principal)
    invoice = await InvoiceRepository(db).get(invoice_id)
    if invoice is None or str(invoice.school_id) != str(school_id):
        raise NotFoundError("Invoice not found")
    # Same widening as _guard_payable: a parent verifying the payment they just
    # made must not be refused because the invoice names the bursar as payer.
    if not await may_see_invoice(invoice, principal, db):
        raise ForbiddenError("Not your invoice")

    # The simulated provider's "success" proves nothing: it is believed only
    # where simulating is allowed, never for a real school in production.
    mode = await _school_mode(db, principal)
    if mode is None:
        raise OnlinePaymentUnavailable(UNAVAILABLE)

    order = await _order(db, body.order_id)
    if (order is None or str(order.school_id) != str(school_id)
            or str(order.invoice_id) != str(invoice.id)):
        raise ForbiddenError("This payment was not made for this invoice")
    # Already settled (a double-tap, or the webhook got there first).
    if order.status == "paid" and order.payment_id:
        done = await PaymentRepository(db).get(order.payment_id)
        if done is not None:
            return PaymentOut.model_validate(_ser(done))

    if order.gateway == "razorpay":
        if mode != "live":
            raise OnlinePaymentUnavailable(UNAVAILABLE)
        payment_id = body.payment_id or ""
        if not gateway.verify_checkout(order_id=order.order_id, payment_id=payment_id,
                                       signature=body.signature or ""):
            raise ForbiddenError("Payment signature verification failed")
        # The signature proves Razorpay issued this (order, payment) pair; it
        # says nothing about whether money moved, or how much. Ask Razorpay.
        try:
            paid = await gateway.fetch_payment(payment_id)
        except ValueError as e:
            raise ForbiddenError("Payment signature verification failed") from e
        except Exception as e:  # noqa: BLE001 - Razorpay unreachable: the webhook will record it
            raise GatewayUnconfirmed(
                "Razorpay could not confirm the payment just now. If money left your account it "
                "will be recorded automatically in a few minutes; please do not pay again."
            ) from e
        if (paid.payment_id != payment_id or paid.order_id != order.order_id
                or paid.amount_paise != int(order.amount_paise)
                or paid.currency.upper() != str(order.currency).upper()):
            raise ForbiddenError("Razorpay does not confirm this payment for this invoice")
        if paid.status == "authorized":
            # Held by the bank, not yet received: an authorised payment can
            # still be released back to the payer, so it is pending, not paid.
            # Orders capture automatically (gateway.create_order), so this lasts
            # moments, and the payment.captured webhook records it.
            raise GatewayUnconfirmed(
                "Your bank has approved the payment and Razorpay is completing it. It will be "
                "recorded automatically in a few minutes; please do not pay again."
            )
        if paid.status not in gateway.PAID_STATUSES:
            raise ForbiddenError("Razorpay does not confirm this payment for this invoice")
        reference = payment_id
    elif order.gateway == "simulated":
        if mode != "demo":
            raise OnlinePaymentUnavailable(UNAVAILABLE)
        # Derived here, never taken from the client, so a simulated order is one
        # payment however many ids a client invents for it.
        reference = f"sim_{order.order_id}"
    else:
        raise OnlinePaymentUnavailable(UNAVAILABLE)

    payment, _created = await _apply_gateway_payment(
        db, order=order, gateway_payment_id=reference, paid_by=principal.user_id,
    )
    return PaymentOut.model_validate(_ser(payment))


# ---- online payment: gateway webhook (server-to-server, no principal) ------
@router.post("/webhooks/razorpay", status_code=status.HTTP_200_OK)
async def razorpay_webhook(
    request: Request,
    x_razorpay_signature: str = Header(default=""),
) -> dict:
    """Razorpay's server-to-server word that a payment was captured (or, for
    the audit trail only, refunded or disputed: ``_note_gateway_event``).

    The invoice comes from OUR order row (found by the payment's order_id), not
    from the payment's ``notes``; the amount must be the order's. It is applied
    through the same ``_apply_gateway_payment`` as /verify, so whichever arrives
    second finds the payment already recorded."""
    raw = await request.body()
    if not gateway.verify_webhook(raw_body=raw, signature=x_razorpay_signature):
        raise ForbiddenError("Invalid webhook signature")
    evt = gateway.parse_webhook(raw)
    if _noted(evt["event"]) and evt["order_id"] and evt["payment_id"]:
        return await _note_gateway_event(evt)
    if evt["event"] != "payment.captured" or not evt["order_id"] or not evt["payment_id"]:
        return {"ok": True, "ignored": evt["event"]}

    # RLS-bypassing (the webhook has no school context), so every read below is
    # pinned to the order's own school and invoice explicitly.
    async with system_session() as db:
        order = await _order(db, evt["order_id"])
        if order is None or order.gateway != "razorpay":
            log.warning("razorpay webhook: payment %s is for unknown order %s", evt["payment_id"], evt["order_id"])
            return {"ok": True, "ignored": "unknown_order"}
        if (evt["amount_paise"] != int(order.amount_paise)
                or str(evt["currency"]).upper() != str(order.currency).upper()):
            log.warning("razorpay webhook: payment %s amount %s %s does not match order %s (%s %s)",
                        evt["payment_id"], evt["amount_paise"], evt["currency"], order.order_id,
                        order.amount_paise, order.currency)
            return {"ok": True, "ignored": "amount_mismatch"}
        try:
            _payment, created = await _apply_gateway_payment(
                db, order=order, gateway_payment_id=evt["payment_id"], paid_by=None,
            )
        except (PaymentNotApplicable, NotFoundError) as e:
            log.warning("razorpay webhook: payment %s on order %s not applied: %s",
                        evt["payment_id"], order.order_id, e)
            return {"ok": True, "ignored": "not_payable"}
    return {"ok": True, "duplicate": not created}


# Razorpay events that change what a receipt is worth without being ours to
# apply: a refund made from the Razorpay dashboard, or a chargeback the payer's
# bank opened. They were ignored, so the office never learned that money it had
# receipted had gone back. Each is now written to the school's audit trail
# against the receipt. Nothing is changed on the receipt or the invoice: the
# office records the refund (Fees > Refunds) or answers the dispute.
_NOTED_EVENTS = ("refund.processed",)
_NOTED_PREFIXES = ("payment.dispute.",)


def _noted(event: str) -> bool:
    return event in _NOTED_EVENTS or event.startswith(_NOTED_PREFIXES)


async def _note_gateway_event(evt: dict) -> dict:
    """Record a refund or dispute webhook in the audit trail of the order's school."""
    async with system_session() as db:
        order = await _order(db, evt["order_id"])
        if order is None or order.gateway != "razorpay":
            log.warning("razorpay webhook: %s for payment %s on unknown order %s",
                        evt["event"], evt["payment_id"], evt["order_id"])
            return {"ok": True, "ignored": "unknown_order"}
        payment = await _gateway_payment(db, school_id=order.school_id, gateway_name=order.gateway,
                                         reference=evt["payment_id"])
        if evt["event"].startswith("payment.dispute."):
            action = "fee.gateway_dispute"
            what = (f"Razorpay dispute {evt['dispute_id']} ({evt['event'].rsplit('.', 1)[-1]}) "
                    f"for ₹{evt['dispute_amount']}" + (f": {evt['dispute_reason']}" if evt["dispute_reason"] else ""))
        else:
            action = "fee.gateway_refund"
            what = f"Razorpay refunded ₹{evt['refund_amount']} (refund {evt['refund_id']})"
        on = f"receipt {receipt_no(payment)}" if payment is not None else f"Razorpay payment {evt['payment_id']}"
        await record_audit(
            db, school_id=order.school_id, actor_user_id=None, action=action,
            entity_type="payment" if payment is not None else "payment_order",
            entity_id=payment.id if payment is not None else order.id,
            summary=f"{what} on {on}. The receipt is unchanged: record the refund in Fees > Refunds, "
                    "or answer the dispute.",
        )
    return {"ok": True, "noted": evt["event"]}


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
class RevertIn(BaseModel):
    # Why money recorded as received is being taken back off the bill. A revert
    # used to need no reason at all, so the trail could not say why a receipt
    # went: the reason is required and written into the audit entry.
    reason: str = Field(min_length=3, max_length=500)


@router.post("/payments/{payment_id}/revert", response_model=ReceiptOut)
async def revert_payment(
    payment_id: str,
    body: RevertIn,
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
    # Lock the invoice, then the receipt (the order _apply_payment uses) and
    # re-read both: two clicks on Revert must not take the money off twice.
    invoice = await _lock_invoice(db, payment.invoice_id)
    if invoice is None:
        raise NotFoundError("Invoice not found")
    payment = (await db.execute(
        select(Payment).where(Payment.id == payment.id)
        .with_for_update().execution_options(populate_existing=True)
    )).scalars().first()
    if payment is None:
        raise NotFoundError("Receipt not found")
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
                       summary=f"Reverted receipt {receipt_no(payment)} of ₹{payment.amount} ({payment.method}) "
                               f"on '{invoice.title}': {body.reason.strip()}")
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
            school_id=school_id,
        )
        sent += await notify_users(
            db, school_id=school_id, user_ids=list(recips), kind="fee",
            title=title, body=message,
            reference_id=inv.id, exclude=principal.user_id,
        )
    return {"reminders_sent": sent}
