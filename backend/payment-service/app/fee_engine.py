"""The fee engine's arithmetic — pure, so it can be tested to the paisa.

Master spec §15 and §16. A school configures components and structures; this
turns a student's placement into invoice lines, applies whatever concessions they
hold, adds tax where it is configured and a late fee where one is due:

    Fee structures for (session, class, stream, section, category)
        → charge per component, for one installment or the year
        → concessions (percentage or fixed, scoped or blanket)
        → tax, if the component carries a rate
        → invoice lines, a subtotal, a discount total, a tax total, a net
        → later: a late fee, once past the due date and the grace period

Deliberately free of I/O. The rules here are the ones a parent will argue about
at a counter, and they have to be checkable without a database — §60 lists fee
calculation, discounts and late fees as the first things to unit test.

Money is ``Decimal`` throughout and rounded once, at the end of each line, to two
places. A float would drift over a year of monthly invoices, and the drift lands
in the balance a family is chased for.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

TWO = Decimal("0.01")
ZERO = Decimal("0.00")

# How often a charge falls due. CUSTOM means the structure names its own
# installments, with their own dates and amounts.
FREQUENCIES: tuple[str, ...] = (
    "ONE_TIME", "MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY", "CUSTOM",
)

# How many times a frequency falls in one session. CUSTOM has no fixed count —
# its installments are rows — so it is absent on purpose and callers must handle
# it rather than silently getting a 1.
PERIODS_PER_YEAR: dict[str, int] = {
    "ONE_TIME": 1, "MONTHLY": 12, "QUARTERLY": 4, "HALF_YEARLY": 2, "YEARLY": 1,
}

CONCESSION_KINDS: tuple[str, ...] = (
    "discount", "scholarship", "sibling", "staff_ward", "waiver", "other",
)
VALUE_TYPES: tuple[str, ...] = ("percent", "fixed")
LATE_FEE_TYPES: tuple[str, ...] = ("none", "fixed", "percent", "per_day")


def money(value) -> Decimal:
    """A money amount, rounded half-up to two places. Half-up because that is
    what a counter does with a rupee, and bankers' rounding on a fee bill reads
    as an error to the person paying it."""
    return Decimal(str(value or 0)).quantize(TWO, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class Charge:
    """One component's charge for one billing period, before concessions."""

    component_id: str
    component_name: str
    amount: Decimal
    frequency: str = "YEARLY"
    taxable: bool = False
    tax_rate: Decimal = ZERO
    installment_label: str | None = None
    due_date: date | None = None
    structure_id: str | None = None


@dataclass(frozen=True)
class Concession:
    """A reduction a student holds. ``component_id`` None means every component."""

    id: str
    name: str
    kind: str
    value_type: str
    value: Decimal
    component_id: str | None = None
    # A cap on what a percentage concession may take off, in currency. 0 = no cap.
    max_amount: Decimal = ZERO


@dataclass
class Line:
    """One invoice line, priced."""

    component_id: str
    description: str
    quantity: Decimal
    unit_amount: Decimal
    discount: Decimal
    tax_rate: Decimal
    tax_amount: Decimal
    amount: Decimal
    # Which concessions reduced this line, for the invoice's own explanation —
    # "why is this bill less than my neighbour's" must be answerable from the
    # invoice, not from a support call.
    concessions: list[str] = field(default_factory=list)
    due_date: date | None = None
    # The fee structure this line bills, so an invoice line records exactly which
    # structure and occurrence it charged (generation skips what was billed).
    structure_id: str | None = None


@dataclass
class Bill:
    """A priced invoice, before it is written down."""

    lines: list[Line] = field(default_factory=list)
    subtotal: Decimal = ZERO
    discount_total: Decimal = ZERO
    tax_total: Decimal = ZERO
    net_total: Decimal = ZERO

    @property
    def is_empty(self) -> bool:
        return not self.lines


def period_amount(annual_or_period_amount: Decimal, frequency: str, *, installments: int = 0) -> Decimal:
    """What falls due once, for a structure priced per period.

    A structure's amount is the amount **per occurrence**, not per year: a
    monthly tuition of 2,000 is 2,000 a month. That is the way schools quote
    fees, and dividing an annual figure by twelve produces the recurring
    rounding argument (2,000.00 × 12 ≠ 24,000.04).

    ``installments`` is only consulted for CUSTOM, where the structure's own rows
    carry the amounts and this is a fallback split.
    """
    amount = money(annual_or_period_amount)
    if frequency == "CUSTOM" and installments > 0:
        return money(amount / Decimal(installments))
    return amount


def applicable_concessions(
    concessions: list[Concession], component_id: str
) -> list[Concession]:
    """The concessions that touch one component: its own, plus the blanket ones."""
    return [c for c in concessions if c.component_id in (None, component_id)]


def reduce_line(gross: Decimal, concessions: list[Concession]) -> tuple[Decimal, list[str]]:
    """A component's charge after its concessions, and which ones applied.

    Percentages are taken off the **gross**, not off the running balance, so the
    order two concessions were created in cannot change what a family pays. Fixed
    amounts then come off what is left. Nothing can take a line below zero: a
    scholarship larger than the fee is a free line, never a credit the ERP would
    have to owe somebody.
    """
    gross = money(gross)
    if gross <= ZERO:
        return ZERO, []
    applied: list[str] = []
    off = ZERO
    for c in concessions:
        if c.value_type == "percent":
            cut = money(gross * money(c.value) / Decimal(100))
            if c.max_amount and c.max_amount > ZERO:
                cut = min(cut, money(c.max_amount))
        else:
            cut = money(c.value)
        cut = min(cut, gross - off)
        if cut <= ZERO:
            continue
        off += cut
        applied.append(c.name)
    return money(off), applied


def build_bill(charges: list[Charge], concessions: list[Concession] | None = None) -> Bill:
    """Price a set of charges into invoice lines and totals."""
    concessions = concessions or []
    bill = Bill()
    for ch in charges:
        gross = money(ch.amount)
        if gross <= ZERO:
            # A zero-priced component is not billed. An invoice line reading 0.00
            # invites a parent to ask what it is for, and the answer is nothing.
            continue
        discount, applied = reduce_line(gross, applicable_concessions(concessions, ch.component_id))
        taxable_base = gross - discount
        rate = money(ch.tax_rate) if ch.taxable else ZERO
        tax = money(taxable_base * rate / Decimal(100)) if rate > ZERO else ZERO
        bill.lines.append(
            Line(
                component_id=ch.component_id,
                description=(
                    f"{ch.component_name} — {ch.installment_label}"
                    if ch.installment_label else ch.component_name
                ),
                quantity=Decimal("1"),
                unit_amount=gross,
                discount=discount,
                tax_rate=rate,
                tax_amount=tax,
                amount=money(taxable_base + tax),
                concessions=applied,
                due_date=ch.due_date,
                structure_id=ch.structure_id,
            )
        )
    bill.subtotal = money(sum((line.unit_amount for line in bill.lines), ZERO))
    bill.discount_total = money(sum((line.discount for line in bill.lines), ZERO))
    bill.tax_total = money(sum((line.tax_amount for line in bill.lines), ZERO))
    bill.net_total = money(sum((line.amount for line in bill.lines), ZERO))
    return bill


def late_fee(
    *,
    outstanding: Decimal,
    due_date: date | None,
    on: date,
    fee_type: str,
    value: Decimal,
    grace_days: int = 0,
    cap: Decimal = ZERO,
) -> Decimal:
    """What a late payment has added to it, as of ``on``.

    Zero while anything about the situation says it should be: nothing
    outstanding, no due date, no rule, still inside the grace period, or the day
    it is due. A late fee that starts on the due date itself is the single most
    common fee complaint, and the grace period exists precisely so a school can
    say when it starts.

    ``cap`` bounds a per-day rule. Without one, a forgotten invoice grows without
    limit and the first person to notice is a parent with an impossible bill.
    """
    outstanding = money(outstanding)
    if outstanding <= ZERO or due_date is None or fee_type == "none":
        return ZERO
    days_late = (on - due_date).days - int(grace_days or 0)
    if days_late <= 0:
        return ZERO
    value = money(value)
    if fee_type == "fixed":
        fee = value
    elif fee_type == "percent":
        fee = money(outstanding * value / Decimal(100))
    elif fee_type == "per_day":
        fee = money(value * Decimal(days_late))
    else:
        return ZERO
    if cap and cap > ZERO:
        fee = min(fee, money(cap))
    # A late fee larger than the debt it is charged on is indefensible at a
    # counter, so it is capped there whatever the rule computes.
    return min(fee, outstanding)


def payment_status(
    *, net_total: Decimal, paid: Decimal, refunded: Decimal = ZERO,
    due_date: date | None = None, on: date | None = None, cancelled: bool = False,
) -> str:
    """One invoice's status, from its money. Master spec §17's set.

    Derived rather than stored-and-trusted, so a part-payment can never leave a
    row saying "paid". Overdue is a view of an unpaid invoice past its date, not a
    third thing an invoice becomes — a payment tomorrow makes it paid, and nothing
    has to remember to change it back.
    """
    net_total, paid, refunded = money(net_total), money(paid), money(refunded)
    if cancelled:
        return "cancelled"
    # A refund marks a settled invoice only. One with money still owing stays
    # partial / overdue, or the rest would drop out of every dues list.
    if paid >= net_total and net_total > ZERO:
        if refunded > ZERO:
            return "refunded" if refunded >= paid else "partially_refunded"
        return "paid"
    if paid > ZERO:
        return "partial"
    if due_date is not None and (on or date.today()) > due_date:
        return "overdue"
    return "pending"


def installment_dates(
    frequency: str, *, session_start: date, session_end: date | None = None
) -> list[date]:
    """The due dates a recurring structure generates across one session.

    Month arithmetic by hand rather than by library: the dependency is not worth
    it for this, and "the 31st of the month" has to land on a real date in
    February. The day is clamped, so a fee due on the 31st falls on the 28th or
    29th rather than on the 3rd of March.
    """
    per_year = PERIODS_PER_YEAR.get(frequency)
    if not per_year:
        return []
    step = 12 // per_year
    out: list[date] = []
    for i in range(per_year):
        month_index = session_start.month - 1 + step * i
        year = session_start.year + month_index // 12
        month = month_index % 12 + 1
        day = min(session_start.day, _days_in_month(year, month))
        when = date(year, month, day)
        if session_end and when > session_end:
            break
        out.append(when)
    return out


def _days_in_month(year: int, month: int) -> int:
    if month == 12:
        return 31
    return (date(year + month // 12, month % 12 + 1, 1) - date(year, month, 1)).days


__all__ = [
    "CONCESSION_KINDS", "FREQUENCIES", "LATE_FEE_TYPES", "PERIODS_PER_YEAR",
    "VALUE_TYPES", "ZERO", "Bill", "Charge", "Concession", "Line",
    "applicable_concessions", "build_bill", "installment_dates", "late_fee",
    "money", "payment_status", "period_amount", "reduce_line",
]
