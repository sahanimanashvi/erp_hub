"""Payments models — fee catalog, invoices, and payment transactions.

Tenant-scoped (RLS). The invoice carries a denormalized ``recipient_user_id``
(the payer's user id — the ownership key for "my invoices") plus optional
``student_id`` / ``student_name`` for display, so the service stays self-contained
(no cross-service calls). References out are plain UUIDs; the invoice→payment FK
is enforced.
"""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

from skolar_common.models import TenantModel
from sqlalchemy import BigInteger, Boolean, Date, ForeignKey, Index, Integer, Numeric, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship


class FeeItem(TenantModel):
    """A reusable fee definition (e.g. 'Tuition — Term 1')."""

    __tablename__ = "fee_items"

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    due_date: Mapped[date | None] = mapped_column(Date)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class FeeComponent(TenantModel):
    """What a school charges for — tuition, transport, laboratory, its own ideas.

    Master spec §15 lists the usual components but requires that "schools must be
    able to create their own", so this is a table, not an enum. ``category`` is
    free text for the school's own reporting.
    """

    __tablename__ = "fee_components"

    code: Mapped[str] = mapped_column(String(32), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str | None] = mapped_column(String(40))
    # Whether a refund of this component is offered at all (§17): an admission fee
    # usually is not.
    refundable: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    taxable: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    tax_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=0, nullable=False)
    # The HSN / SAC code the component is invoiced under, printed on the tax invoice.
    hsn_sac: Mapped[str | None] = mapped_column(String(10))
    display_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class FeeStructure(TenantModel):
    """What one component costs, for whoever it applies to.

    Every dimension §15 lists, and each of them nullable, because "any" is the
    common case: a structure with only a session set prices that component for the
    whole school. Where two structures both match a student, the more specific one
    wins — see ``resolve_structures`` in the fees route.

    ``amount`` is per OCCURRENCE, not per year (see ``fee_engine.period_amount``).
    """

    __tablename__ = "fee_structures"

    component_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fee_components.id", ondelete="RESTRICT"),
        nullable=False, index=True,
    )
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    class_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    stream_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    section_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    student_category: Mapped[str | None] = mapped_column(String(32))
    frequency: Mapped[str] = mapped_column(String(16), default="YEARLY", nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    due_day: Mapped[int | None] = mapped_column(Integer)
    effective_from: Mapped[date | None] = mapped_column(Date)
    effective_to: Mapped[date | None] = mapped_column(Date)
    # none | fixed | percent | per_day
    late_fee_type: Mapped[str] = mapped_column(String(12), default="none", nullable=False)
    late_fee_value: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    late_fee_cap: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    grace_days: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))

    installments: Mapped[list[FeeStructureInstallment]] = relationship(
        back_populates="structure", cascade="all, delete-orphan",
    )


class FeeStructureInstallment(TenantModel):
    """A CUSTOM structure's own installment: its label, amount and date."""

    __tablename__ = "fee_structure_installments"

    structure_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fee_structures.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    label: Mapped[str] = mapped_column(String(64), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    due_date: Mapped[date | None] = mapped_column(Date)

    structure: Mapped[FeeStructure] = relationship(back_populates="installments")


class FeeConcession(TenantModel):
    """A reduction a school offers: a discount, a scholarship, a sibling rule.

    ``component_id`` NULL means it reduces every component. Percentages may carry
    a cap, because "20% off, up to Rs 5,000" is how scholarships are actually
    written.
    """

    __tablename__ = "fee_concessions"

    code: Mapped[str] = mapped_column(String(32), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    # discount | scholarship | sibling | staff_ward | waiver | other
    kind: Mapped[str] = mapped_column(String(16), default="discount", nullable=False)
    value_type: Mapped[str] = mapped_column(String(8), default="percent", nullable=False)
    value: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    max_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    component_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fee_components.id", ondelete="CASCADE")
    )
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    class_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    student_category: Mapped[str | None] = mapped_column(String(32))
    needs_approval: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class StudentConcession(TenantModel):
    """One student holding one concession, for one session.

    Only ``approved`` reduces a bill, so an award still waiting for a signature
    never quietly discounts anything.
    """

    __tablename__ = "student_concessions"

    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    concession_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fee_concessions.id", ondelete="CASCADE"), nullable=False
    )
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # pending | approved | rejected | withdrawn
    status: Mapped[str] = mapped_column(String(12), default="pending", nullable=False)
    approved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    approved_on: Mapped[date | None] = mapped_column(Date)
    reason: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class Invoice(TenantModel):
    __tablename__ = "invoices"

    recipient_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, index=True
    )
    student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    student_name: Mapped[str | None] = mapped_column(String(200))
    fee_item_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    amount_paid: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    # ``amount`` is the NET payable. These two record how it got there: what was
    # knocked off (a discount) and what was added (a late fine), for the summary.
    discount: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    fine: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    due_date: Mapped[date | None] = mapped_column(Date)
    # status: pending | partial | paid | overdue | cancelled | refunded |
    # partially_refunded — derived from the money by ``fee_engine.payment_status``
    # rather than set by hand, so a part-payment can never leave a row saying paid.
    # Up to "partially_refunded" (0006_invoice_status_len).
    status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False, index=True)
    issued_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # ---- The fee engine (§16) ----
    # The school's configured number. Existing invoices were backfilled with the
    # derived form already shown on screen, so nothing a parent holds changed.
    invoice_no: Mapped[str | None] = mapped_column(String(40))
    academic_year_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    class_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    section_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    enrollment_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # Before discount and tax. ``amount`` remains the NET payable it always was.
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    tax_total: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    refunded: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    issued_on: Mapped[date | None] = mapped_column(Date)
    # "April 2026", "Term 1" — what this invoice covers, for the parent reading it.
    period_label: Mapped[str | None] = mapped_column(String(64))
    notes: Mapped[str | None] = mapped_column(Text)
    terms: Mapped[str | None] = mapped_column(Text)
    cancelled_reason: Mapped[str | None] = mapped_column(Text)
    # The day a late fee was last added, so a sweep run twice in one day does not
    # charge twice.
    late_fee_applied_on: Mapped[date | None] = mapped_column(Date)

    # No delete cascade: money received outlives its invoice (the FK is RESTRICT,
    # and passive_deletes="all" stops the ORM deleting or orphaning payments on
    # its own before the database can refuse).
    payments: Mapped[list[Payment]] = relationship(
        back_populates="invoice", cascade="save-update, merge", passive_deletes="all"
    )
    items: Mapped[list[InvoiceItem]] = relationship(
        back_populates="invoice", cascade="all, delete-orphan",
        order_by="InvoiceItem.seq",
    )


class Payment(TenantModel):
    __tablename__ = "payments"

    # RESTRICT: money received is never deleted with its invoice (0008).
    invoice_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False, index=True,
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    # method: cash | card | upi | bank | online
    method: Mapped[str] = mapped_column(String(12), default="online", nullable=False)
    reference: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(12), default="success", nullable=False)
    paid_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # The school's configured receipt number. Backfilled with the derived form the
    # four screens already showed, so no receipt changed its number.
    receipt_no: Mapped[str | None] = mapped_column(String(40))
    # The day the money was taken, which is not always the day it was recorded —
    # a cheque banked on Monday for a payment made on Saturday.
    paid_on: Mapped[date | None] = mapped_column(Date)
    refunded: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    collected_by_name: Mapped[str | None] = mapped_column(String(120))
    # "razorpay" | "simulated" for money taken through the online gateway (then
    # ``reference`` is the gateway's payment id), NULL for anything recorded at
    # the counter. Unique per (school_id, gateway, reference) — see
    # 0009_gateway_orders — so one gateway payment can be credited only once.
    gateway: Mapped[str | None] = mapped_column(String(16))

    invoice: Mapped[Invoice] = relationship(back_populates="payments")

    __table_args__ = (
        Index(
            "uq_payments_gateway_reference", "school_id", "gateway", "reference", unique=True,
            postgresql_where=text("gateway IS NOT NULL AND reference IS NOT NULL"),
        ),
    )


class PaymentOrder(TenantModel):
    """A gateway order this server opened: for which invoice, for how much.

    ``/verify`` and the webhook only ever credit a payment against the order it
    was made for, so a valid (order, payment, signature) triple from one small
    payment cannot be replayed against some other invoice, and the amount
    credited is the order's — never the invoice's balance at verify time.
    ``status`` goes ``created`` → ``paid`` exactly once (0009_gateway_orders).
    """

    __tablename__ = "payment_orders"

    invoice_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False, index=True,
    )
    gateway: Mapped[str] = mapped_column(String(16), nullable=False)
    order_id: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    amount_paise: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    # created | paid
    status: Mapped[str] = mapped_column(String(12), default="created", nullable=False)
    gateway_payment_id: Mapped[str | None] = mapped_column(String(64))
    payment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("payments.id", ondelete="RESTRICT")
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class InvoiceItem(TenantModel):
    """One line of an invoice (§16): what it is, what it cost, what came off it."""

    __tablename__ = "invoice_items"

    invoice_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("invoices.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    component_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fee_components.id", ondelete="SET NULL")
    )
    structure_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("fee_structures.id", ondelete="SET NULL")
    )
    description: Mapped[str] = mapped_column(String(240), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=1, nullable=False)
    unit_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    discount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    tax_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=0, nullable=False)
    tax_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    # The concessions that reduced this line, by name, so the invoice explains
    # itself without a support call.
    concessions: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    due_date: Mapped[date | None] = mapped_column(Date)
    seq: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    invoice: Mapped[Invoice] = relationship(back_populates="items")


class FeeRefund(TenantModel):
    """Money going back (§17), with its own approval.

    Money leaves at ``paid`` and only there, which is the transition the audit row
    is written for. A refund is never a negative payment: netting them would make
    a day's collection figure meaningless.
    """

    __tablename__ = "fee_refunds"

    refund_no: Mapped[str | None] = mapped_column(String(40))
    invoice_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False, index=True,
    )
    payment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("payments.id", ondelete="SET NULL")
    )
    student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    method: Mapped[str] = mapped_column(String(16), default="bank", nullable=False)
    reference: Mapped[str | None] = mapped_column(String(120))
    # requested | approved | paid | rejected
    status: Mapped[str] = mapped_column(String(12), default="requested", nullable=False)
    requested_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    approved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    approved_on: Mapped[date | None] = mapped_column(Date)
    paid_on: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)


class FeeSubmission(TenantModel):
    """A form a parent fills after paying and sends to the fee department.

    Self-contained (plain UUID references, no cross-service FK). The fee
    department reads these by school; the submitter reads their own.
    """

    __tablename__ = "fee_submissions"

    student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    student_name: Mapped[str | None] = mapped_column(String(200))
    payment_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    invoice_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    submitted_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    parent_name: Mapped[str] = mapped_column(String(200), nullable=False)
    contact: Mapped[str | None] = mapped_column(String(40))
    purpose: Mapped[str] = mapped_column(String(60), default="fee_payment", nullable=False)
    amount: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))
    reference: Mapped[str | None] = mapped_column(String(120))
    message: Mapped[str | None] = mapped_column(Text)
    # workflow: new -> acknowledged -> resolved
    status: Mapped[str] = mapped_column(String(12), default="new", nullable=False, index=True)
