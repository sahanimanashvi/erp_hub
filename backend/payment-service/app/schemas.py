"""Pydantic contracts for payment-service."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# Invoices and payments store money as numeric(10, 2). A larger figure used to
# reach the database and come back as a 500, "An unexpected error occurred",
# on Add Fee Payment (sheet round 9, BUG-41); it is refused as a 422 instead.
MAX_AMOUNT = Decimal("99999999.99")


# ---- Fee items (catalog) ----
class FeeItemCreate(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    description: str | None = None
    amount: Decimal = Field(gt=0)
    due_date: date | None = None


class FeeItemUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = None
    amount: Decimal | None = Field(default=None, gt=0)
    due_date: date | None = None
    is_active: bool | None = None


class FeeItemOut(ORMModel):
    id: str
    name: str
    description: str | None
    amount: Decimal
    due_date: date | None
    is_active: bool


# ---- Invoices ----
class InvoiceCreate(BaseModel):
    # Optional: for a manual over-the-counter collection the recipient defaults to
    # the issuing manager; the fee is still attributed via student_id/student_name.
    recipient_user_id: str | None = None
    student_id: str | None = None
    student_name: str | None = None
    fee_item_id: str | None = None
    title: str | None = Field(default=None, max_length=200)
    amount: Decimal | None = Field(default=None, gt=0, le=MAX_AMOUNT)
    due_date: date | None = None


class InvoiceOut(ORMModel):
    id: str
    # The school's configured number (master spec §27). Optional because an
    # invoice raised before the numbering engine carries the backfilled form.
    invoice_no: str | None = None
    recipient_user_id: str
    student_id: str | None
    student_name: str | None
    fee_item_id: str | None
    title: str
    # What this invoice covers — "April 2026", "Term 1" — for the parent reading it.
    period_label: str | None = None
    # ``amount`` is the NET payable; ``subtotal`` is before discount and tax.
    subtotal: Decimal = Decimal("0")
    amount: Decimal
    amount_paid: Decimal
    discount: Decimal = Decimal("0")
    tax_total: Decimal = Decimal("0")
    fine: Decimal = Decimal("0")
    refunded: Decimal = Decimal("0")
    due_date: date | None
    issued_on: date | None = None
    status: str
    notes: str | None = None
    terms: str | None = None
    created_at: datetime


class InvoiceDiscountIn(BaseModel):
    """Knock an amount (or a percentage of the balance) off an invoice."""
    amount: Decimal | None = Field(default=None, gt=0)
    percent: Decimal | None = Field(default=None, gt=0, le=100)
    reason: str | None = Field(default=None, max_length=200)


class InvoiceFineIn(BaseModel):
    """Add a late fine to an invoice (raises the payable amount)."""
    amount: Decimal = Field(gt=0, le=MAX_AMOUNT)
    reason: str | None = Field(default=None, max_length=200)


class FeeItemAssignee(BaseModel):
    student_id: str
    student_name: str | None = Field(default=None, max_length=200)
    recipient_user_id: str | None = None


class FeeItemAssignIn(BaseModel):
    """Raise one invoice per student for a fee item (skips students who already have one)."""
    students: list[FeeItemAssignee] = Field(min_length=1, max_length=500)


class FeeItemAssignOut(BaseModel):
    created: int
    skipped: int


# ---- Payments ----
class PaymentCreate(BaseModel):
    amount: Decimal = Field(gt=0, le=MAX_AMOUNT)
    method: str = Field(default="online", pattern=r"^(cash|card|upi|bank|online|cheque)$")
    reference: str | None = Field(default=None, max_length=120)


class PaymentOut(ORMModel):
    id: str
    invoice_id: str
    # The receipt number the payment is known by — the school's series (REC…)
    # since the numbering engine, else the derived RCP/<id> older receipts
    # were printed with (same rule as api/serialize.receipt_no). Screens used to
    # print RCP/<id> for every payment, so the counter's receipt, the receipt
    # list, the day book and the audit log named one payment differently.
    receipt_no: str | None = None
    amount: Decimal
    method: str
    reference: str | None
    status: str
    paid_by: str | None
    created_at: datetime
    # When the row last changed — for a reverted receipt, the revert date.
    updated_at: datetime | None = None

    @model_validator(mode="after")
    def _receipt_fallback(self) -> "PaymentOut":
        if not self.receipt_no:
            self.receipt_no = f"RCP/{str(self.id)[:8].upper()}"
        return self


class ReceiptOut(PaymentOut):
    """A payment joined with the invoice it settled — what the receipt reports
    (Download Receipt PDF/Excel, Receipt Revert Report) list."""
    student_id: str | None = None
    student_name: str | None = None
    invoice_title: str | None = None
    invoice_status: str | None = None
    fee_item_id: str | None = None


# ---- Online payment (gateway) ----
class OrderOut(BaseModel):
    """Everything the browser checkout needs to open the gateway."""
    provider: str          # "razorpay" | "simulated"
    order_id: str
    amount: int            # in paise (smallest unit), what the gateway expects
    currency: str
    key_id: str            # public key for Razorpay Checkout ("" when simulated)
    invoice_id: str
    name: str              # shown on the checkout
    description: str


class VerifyIn(BaseModel):
    """Posted back after checkout. In simulated mode only order_id is required."""
    order_id: str
    payment_id: str | None = Field(default=None, max_length=120)
    signature: str | None = Field(default=None, max_length=256)


# ---- Fee submission (parent form to the fee department) ----
class FeeSubmissionCreate(BaseModel):
    parent_name: str = Field(min_length=1, max_length=200)
    contact: str | None = Field(default=None, max_length=40)
    purpose: str = Field(default="fee_payment", max_length=60)
    student_id: str | None = None
    student_name: str | None = Field(default=None, max_length=200)
    payment_id: str | None = None
    invoice_id: str | None = None
    amount: Decimal | None = Field(default=None, ge=0)
    reference: str | None = Field(default=None, max_length=120)
    message: str | None = Field(default=None, max_length=2000)


class FeeSubmissionOut(ORMModel):
    id: str
    student_id: str | None
    student_name: str | None
    payment_id: str | None
    invoice_id: str | None
    submitted_by: str | None
    parent_name: str
    contact: str | None
    purpose: str
    amount: Decimal | None
    reference: str | None
    message: str | None
    status: str
    created_at: datetime


class TransactionOut(BaseModel):
    """A payment joined with its invoice — one receipt line for the reports."""
    id: str
    receipt_no: str
    invoice_id: str
    invoice_title: str
    student_id: str | None
    student_name: str | None
    amount: Decimal
    method: str
    reference: str | None
    status: str
    paid_by: str | None
    created_at: datetime


class CollectionSummary(BaseModel):
    """Authoritative money totals, computed in the database over EVERY invoice.

    The counts below are deliberately explicit. ``pending_count`` lumps partly
    paid and wholly unpaid invoices together, which is right for "how many still
    owe something" and wrong for "how many have paid nothing" — a screen showing
    one while filtering by the other contradicts itself on its own page.
    """

    invoices: int
    total_billed: Decimal
    total_collected: Decimal
    outstanding: Decimal
    paid_count: int
    pending_count: int          # partial + unpaid
    partial_count: int = 0
    unpaid_count: int = 0
    cancelled_count: int = 0
    collection_rate_pct: float = 0.0


class Ok(BaseModel):
    ok: bool = True
    # What happened, when the answer is more than "yes". Deleting a fee component
    # that invoices refer to switches it off instead, and saying so is the
    # difference between a clear outcome and a school wondering why it is still
    # listed.
    message: str | None = None


# ============================================================================
# The fee configuration engine (master spec §15, §16, §17)
# ============================================================================
class FeeComponentCreate(BaseModel):
    """What a school charges for. §15 lists the usual ones but requires that
    schools be able to create their own, so nothing here is an enum."""

    code: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=120)
    description: str | None = None
    category: str | None = Field(default=None, max_length=40)
    refundable: bool = False
    taxable: bool = False
    tax_rate: Decimal = Field(default=Decimal("0"), ge=0, le=100)
    hsn_sac: str | None = Field(default=None, pattern=r"^([0-9]{4,8})?$")
    display_order: int = Field(default=0, ge=0, le=999)
    is_active: bool = True


class FeeComponentUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    category: str | None = Field(default=None, max_length=40)
    refundable: bool | None = None
    taxable: bool | None = None
    tax_rate: Decimal | None = Field(default=None, ge=0, le=100)
    hsn_sac: str | None = Field(default=None, pattern=r"^([0-9]{4,8})?$")
    display_order: int | None = Field(default=None, ge=0, le=999)
    is_active: bool | None = None


class FeeComponentOut(BaseModel):
    id: str
    code: str
    name: str
    description: str | None
    category: str | None
    refundable: bool
    taxable: bool
    tax_rate: Decimal
    hsn_sac: str | None = None
    display_order: int
    is_active: bool


class InstallmentIn(BaseModel):
    seq: int = Field(default=0, ge=0, le=99)
    label: str = Field(min_length=1, max_length=64)
    amount: Decimal = Field(ge=0)
    due_date: date | None = None


class FeeStructureCreate(BaseModel):
    """What one component costs, for whoever it applies to.

    Every dimension is optional because "any" is the common case: a structure with
    only a session set prices that component for the whole school. ``amount`` is
    per OCCURRENCE — a monthly tuition of 2,000 is 2,000 a month.
    """

    component_id: str
    academic_year_id: str | None = None
    class_id: str | None = None
    stream_id: str | None = None
    section_id: str | None = None
    student_category: str | None = Field(default=None, max_length=32)
    frequency: str = "YEARLY"
    amount: Decimal = Field(ge=0)
    due_day: int | None = Field(default=None, ge=1, le=31)
    effective_from: date | None = None
    effective_to: date | None = None
    late_fee_type: str = "none"
    late_fee_value: Decimal = Field(default=Decimal("0"), ge=0)
    # 0 means uncapped. A per-day rule without one grows a forgotten invoice
    # without limit.
    late_fee_cap: Decimal = Field(default=Decimal("0"), ge=0)
    grace_days: int = Field(default=0, ge=0, le=180)
    is_active: bool = True
    notes: str | None = None
    installments: list[InstallmentIn] = Field(default_factory=list, max_length=24)


class FeeStructureUpdate(BaseModel):
    academic_year_id: str | None = None
    class_id: str | None = None
    stream_id: str | None = None
    section_id: str | None = None
    student_category: str | None = Field(default=None, max_length=32)
    frequency: str | None = None
    amount: Decimal | None = Field(default=None, ge=0)
    due_day: int | None = Field(default=None, ge=1, le=31)
    effective_from: date | None = None
    effective_to: date | None = None
    late_fee_type: str | None = None
    late_fee_value: Decimal | None = Field(default=None, ge=0)
    late_fee_cap: Decimal | None = Field(default=None, ge=0)
    grace_days: int | None = Field(default=None, ge=0, le=180)
    is_active: bool | None = None
    notes: str | None = None
    # None leaves the installments alone; a list replaces them.
    installments: list[InstallmentIn] | None = None


class FeeStructureOut(BaseModel):
    id: str
    component_id: str
    component_name: str | None = None
    academic_year_id: str | None
    class_id: str | None
    stream_id: str | None
    section_id: str | None
    student_category: str | None
    frequency: str
    amount: Decimal
    due_day: int | None
    effective_from: date | None
    effective_to: date | None
    late_fee_type: str
    late_fee_value: Decimal
    late_fee_cap: Decimal
    grace_days: int
    is_active: bool
    notes: str | None
    installments: list[dict] = Field(default_factory=list)


class FeeConcessionCreate(BaseModel):
    code: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=120)
    kind: str = "discount"
    value_type: str = "percent"
    value: Decimal = Field(default=Decimal("0"), ge=0)
    # "20% off, up to Rs 5,000" is how scholarships are actually written. 0 = no cap.
    max_amount: Decimal = Field(default=Decimal("0"), ge=0)
    # None reduces every component.
    component_id: str | None = None
    academic_year_id: str | None = None
    class_id: str | None = None
    student_category: str | None = Field(default=None, max_length=32)
    needs_approval: bool = True
    is_active: bool = True
    notes: str | None = None


class FeeConcessionUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    kind: str | None = None
    value_type: str | None = None
    value: Decimal | None = Field(default=None, ge=0)
    max_amount: Decimal | None = Field(default=None, ge=0)
    component_id: str | None = None
    academic_year_id: str | None = None
    class_id: str | None = None
    student_category: str | None = Field(default=None, max_length=32)
    needs_approval: bool | None = None
    is_active: bool | None = None
    notes: str | None = None


class FeeConcessionOut(BaseModel):
    id: str
    code: str
    name: str
    kind: str
    value_type: str
    value: Decimal
    max_amount: Decimal
    component_id: str | None
    academic_year_id: str | None
    class_id: str | None
    student_category: str | None
    needs_approval: bool
    is_active: bool
    notes: str | None


class StudentConcessionCreate(BaseModel):
    concession_id: str
    academic_year_id: str | None = None
    reason: str | None = None


class StudentConcessionOut(BaseModel):
    id: str
    student_id: str
    concession_id: str
    concession_name: str | None = None
    academic_year_id: str | None
    # Only 'approved' reduces a bill.
    status: str
    approved_on: date | None
    reason: str | None
    # Filled by the school-wide register (GET /student-concessions).
    student_name: str | None = None
    admission_no: str | None = None


class GenerateInvoicesIn(BaseModel):
    """Raise invoices for a session, class or section from the fee structures.

    ``period`` is "YYYY-MM" for one month's occurrence, a number for the nth
    installment, or absent for the whole session's bill.
    """

    academic_year_id: str
    class_id: str | None = None
    section_id: str | None = None
    student_ids: list[str] = Field(default_factory=list, max_length=2000)
    component_ids: list[str] = Field(default_factory=list, max_length=60)
    period: str | None = Field(default=None, max_length=16)
    issue_date: date | None = None
    # Overrides the due date the structure's own schedule implies.
    due_date: date | None = None
    notes: str | None = None
    terms: str | None = None
    # Price everything and write nothing. A generation run touches every family in
    # a class, and finding out afterwards is too late.
    dry_run: bool = False


class GenerateInvoicesOut(BaseModel):
    created: int
    skipped: int
    dry_run: bool
    total_amount: Decimal
    invoices: list[dict] = Field(default_factory=list)
    # Who was left out and why — already invoiced for that period, or nothing
    # falling due in it.
    skipped_students: list[dict] = Field(default_factory=list)


class InvoiceItemOut(BaseModel):
    id: str
    component_id: str | None
    description: str
    quantity: Decimal
    unit_amount: Decimal
    discount: Decimal
    tax_rate: Decimal
    tax_amount: Decimal
    amount: Decimal
    # The concessions that reduced this line, by name.
    concessions: list[str] = Field(default_factory=list)
    due_date: date | None
    seq: int


class LateFeeRunIn(BaseModel):
    as_of: date | None = None
    dry_run: bool = False


class LateFeeRunOut(BaseModel):
    charged: int
    skipped: int
    total: Decimal
    dry_run: bool
    invoices: list[dict] = Field(default_factory=list)


class RefundCreate(BaseModel):
    invoice_id: str
    payment_id: str | None = None
    amount: Decimal = Field(gt=0)
    reason: str = Field(min_length=3, max_length=1000)
    method: str = "bank"
    reference: str | None = Field(default=None, max_length=120)
    notes: str | None = None


class RefundApproveIn(BaseModel):
    """A decision on a refund or a concession award. ``reason`` is recorded."""

    status: str
    reason: str | None = Field(default=None, max_length=1000)


class RefundOut(BaseModel):
    id: str
    refund_no: str | None
    invoice_id: str
    payment_id: str | None
    student_id: str | None
    amount: Decimal
    reason: str
    method: str
    reference: str | None
    status: str
    approved_on: date | None
    paid_on: date | None
    notes: str | None
    # Filled from the invoice, so the register can say whose money it is.
    invoice_no: str | None = None
    student_name: str | None = None


class StudentFeeSummary(BaseModel):
    """One student's whole fee position — the number a parent asks for."""

    student_id: str
    invoices: int
    billed: Decimal
    paid: Decimal
    refunded: Decimal
    outstanding: Decimal
    overdue: Decimal
    concessions: list[str] = Field(default_factory=list)
    next_due: date | None = None
