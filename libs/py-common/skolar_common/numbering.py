"""The numbering engine — one configurable, backend-guaranteed document number.

Master spec §27: every school configures its own prefixes, padding and reset
rule, and "never generate document numbers only on the frontend — the backend
must guarantee uniqueness".

Before this existed, each kind of document invented its own number where it was
issued. Certificates did it by reading every existing number, taking the largest
and adding one: not configurable, and two clerks pressing Issue in the same
second get the same number, because nothing holds a lock between the read and
the write.

Here the counter is a row, and allocating takes that row's lock:

    SELECT ... FOR UPDATE  →  reset if the period changed  →  next_seq += 1

so two concurrent callers serialise on the row and cannot be handed the same
number. The format is computed from the rule, which a school edits from
Settings → Numbering; nothing about a number is hard-coded per school.

The table lives in the ERP's migrations (``numbering_rules``) but the model is
here, because the services that need a number — the ERP for certificates and
admissions, payments for invoices, receipts and refunds — must allocate from the
same counter. Two counters for one series is two documents with one number.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date

from sqlalchemy import Boolean, Integer, String, select, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from .models import TenantModel


@dataclass(frozen=True)
class DocType:
    """A numbered series a school can configure."""

    key: str
    label: str
    prefix: str


# The series the platform issues numbers for. A school may change every field of
# the rule; it may not invent a series, because something has to read it.
DOC_TYPES: tuple[DocType, ...] = (
    DocType("invoice", "Fee invoice", "INV"),
    DocType("receipt", "Fee receipt", "REC"),
    DocType("refund", "Fee refund", "RFD"),
    DocType("admission", "Admission number", "ADM"),
    DocType("enquiry", "Admission enquiry", "ENQ"),
    DocType("application_form", "Application form", "FORM"),
    DocType("admission_receipt", "Admission receipt", "AR"),
    DocType("imprest", "Imprest receipt", "IMP"),
    DocType("gate_pass", "Hostel gate pass", "GP"),
    DocType("certificate", "Certificate", "CERT"),
    DocType("transfer_certificate", "Transfer certificate", "TC"),
    DocType("report_card", "Report card", "RC"),
    DocType("payslip", "Salary slip", "SAL"),
    DocType("id_card", "ID card", "ID"),
    DocType("purchase_order", "Purchase order", "PO"),
    DocType("document", "Generated document", "DOC"),
)

DOC_TYPE_KEYS: frozenset[str] = frozenset(d.key for d in DOC_TYPES)
_BY_KEY = {d.key: d for d in DOC_TYPES}

# When the sequence goes back to 1.
RESET_RULES: tuple[str, ...] = ("never", "yearly", "monthly", "session")


class NumberingRule(TenantModel):
    """One school's counter and format for one series."""

    __tablename__ = "numbering_rules"

    doc_type: Mapped[str] = mapped_column(String(40), nullable=False)
    prefix: Mapped[str] = mapped_column(String(16), default="", nullable=False)
    suffix: Mapped[str] = mapped_column(String(16), default="", nullable=False)
    separator: Mapped[str] = mapped_column(String(4), default="-", nullable=False)
    include_year: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # The academic session's code ("2026-27") rather than the calendar year — a
    # school whose session straddles April to March wants the session in the
    # number, and the two disagree for nine months of every year.
    include_session: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    include_campus: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    padding: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    next_seq: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    reset_rule: Mapped[str] = mapped_column(String(12), default="yearly", nullable=False)
    # The period the counter is currently inside ("2026", "2026-09", "2026-27").
    # A different value on the next allocation is what triggers the reset, so no
    # scheduled job is needed for one to happen on the right day.
    period_key: Mapped[str] = mapped_column(String(16), default="", nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


def default_rule(doc_type: str) -> dict:
    """The rule a school gets before it configures one."""
    d = _BY_KEY.get(doc_type)
    return {
        "doc_type": doc_type,
        "prefix": d.prefix if d else doc_type.upper()[:16],
        "suffix": "",
        "separator": "-",
        "include_year": True,
        "include_session": False,
        "include_campus": False,
        "padding": 5,
        "next_seq": 1,
        "reset_rule": "yearly",
        "period_key": "",
        "active": True,
    }


def period_key(reset_rule: str, *, on: date, session_code: str | None) -> str:
    """The period the counter is inside, for the reset comparison.

    ``session`` with no session code falls back to the calendar year rather than
    to an empty key: an empty key never changes, so the counter would silently
    stop resetting for a school that had asked it to.
    """
    if reset_rule == "yearly":
        return f"{on.year}"
    if reset_rule == "monthly":
        return f"{on.year}-{on.month:02d}"
    if reset_rule == "session":
        return session_code or f"{on.year}"
    return ""


def format_number(
    rule: dict,
    seq: int,
    *,
    on: date | None = None,
    session_code: str | None = None,
    campus_code: str | None = None,
) -> str:
    """Render one number from a rule. Pure — the same inputs always give the same
    string, which is what makes the preview in Settings → Numbering honest."""
    on = on or date.today()
    sep = str(rule.get("separator") or "")
    parts: list[str] = []
    if rule.get("prefix"):
        parts.append(str(rule["prefix"]))
    if rule.get("include_session") and session_code:
        parts.append(str(session_code))
    elif rule.get("include_year"):
        parts.append(f"{on.year}")
    if rule.get("include_campus") and campus_code:
        parts.append(str(campus_code))
    padding = max(1, min(int(rule.get("padding") or 1), 12))
    parts.append(f"{max(int(seq), 0):0{padding}d}")
    out = sep.join(p for p in parts if p != "")
    if rule.get("suffix"):
        out = f"{out}{sep}{rule['suffix']}"
    return out


async def allocate(
    db: AsyncSession,
    *,
    school_id: str | uuid.UUID,
    doc_type: str,
    session_code: str | None = None,
    campus_code: str | None = None,
    on: date | None = None,
) -> str:
    """The next number in a school's series, uniquely.

    Takes the counter row's lock, so two callers in the same instant come out
    with different numbers. The caller's transaction owns the increment: a
    rolled-back invoice releases its number as unused, which is the behaviour a
    finance office expects of a draft that was abandoned.

    Called inside a tenant session, so RLS already scopes the row to the school;
    ``school_id`` is passed because the row may have to be created.
    """
    on = on or date.today()
    row = (
        await db.execute(
            select(NumberingRule)
            .where(NumberingRule.school_id == school_id, NumberingRule.doc_type == doc_type)
            .with_for_update()
        )
    ).scalar_one_or_none()

    if row is None:
        row = NumberingRule(school_id=school_id, **default_rule(doc_type))
        db.add(row)
        await db.flush()
        # Re-take it under the lock: between the flush and here another caller
        # could have inserted the same series (the unique key makes only one of
        # them win, and this reads whichever did).
        row = (
            await db.execute(
                select(NumberingRule)
                .where(NumberingRule.school_id == school_id, NumberingRule.doc_type == doc_type)
                .with_for_update()
            )
        ).scalar_one()

    wanted = period_key(row.reset_rule, on=on, session_code=session_code)
    if wanted != (row.period_key or ""):
        row.next_seq = 1
        row.period_key = wanted

    seq = row.next_seq
    row.next_seq = seq + 1
    await db.flush()
    return format_number(
        {
            "prefix": row.prefix, "suffix": row.suffix, "separator": row.separator,
            "include_year": row.include_year, "include_session": row.include_session,
            "include_campus": row.include_campus, "padding": row.padding,
        },
        seq, on=on, session_code=session_code, campus_code=campus_code,
    )


async def peek(
    db: AsyncSession,
    *,
    school_id: str | uuid.UUID,
    doc_type: str,
    session_code: str | None = None,
    campus_code: str | None = None,
) -> str:
    """What ``allocate`` would return, without consuming it. For the preview."""
    row = (
        await db.execute(
            select(NumberingRule).where(
                NumberingRule.school_id == school_id, NumberingRule.doc_type == doc_type
            )
        )
    ).scalar_one_or_none()
    rule = default_rule(doc_type) if row is None else {
        "prefix": row.prefix, "suffix": row.suffix, "separator": row.separator,
        "include_year": row.include_year, "include_session": row.include_session,
        "include_campus": row.include_campus, "padding": row.padding,
        "next_seq": row.next_seq, "reset_rule": row.reset_rule,
        "period_key": row.period_key,
    }
    on = date.today()
    seq = int(rule.get("next_seq") or 1)
    if period_key(str(rule.get("reset_rule")), on=on, session_code=session_code) != (
        rule.get("period_key") or ""
    ):
        seq = 1
    return format_number(rule, seq, on=on, session_code=session_code, campus_code=campus_code)


async def advisory_unique(db: AsyncSession, label: str) -> None:
    """Serialise a whole series inside this transaction, for a caller that
    allocates outside the rule table (a legacy series being migrated).

    Kept narrow on purpose: the rule row's own lock is the mechanism, and a
    second locking scheme that disagrees with it is how duplicates return.
    """
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:l))"), {"l": label})


__all__ = [
    "DOC_TYPES", "DOC_TYPE_KEYS", "RESET_RULES", "DocType", "NumberingRule",
    "advisory_unique", "allocate", "default_rule", "format_number", "peek", "period_key",
]
