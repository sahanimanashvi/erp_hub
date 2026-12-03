"""Double-entry ledger: chart of accounts, vouchers, and the books built from them.

Every money movement of the school lands here as a journal entry whose debits equal
its credits. Two kinds:

* Vouchers entered on the Vouchers screen: receipt, payment, journal and contra. A
  wrong one is corrected by reversing it (a mirror entry), never by editing it, so
  the books keep their history.
* Entries posted automatically from what the school already records elsewhere: fee
  payments (Dr Cash or Bank, Cr Fee Income), fee refunds paid out (the reverse),
  paid payslips (Dr Salaries, Cr Bank), and the Finance screens' income, expense and
  transfer records. Each names its source and a fingerprint of it, and ``_sync``
  brings them in line with their sources before any book is read: a new source is
  posted, a changed one re-posted, a deleted or cancelled one removed. They are
  corrected at the source, so this module never edits them by hand.

The books (ledger, trial balance, balance sheet, income and expenditure, day book,
bank reconciliation) are all sums over the same lines, so they agree by
construction. Reading them needs FEE_MANAGE: the finance office and the principal,
not parents (who hold FEE_READ for their own invoices).
"""

from __future__ import annotations

import hashlib
import json
import re
import xml.etree.ElementTree as ET
from datetime import date as date_cls
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.school_clock import school_now

router = APIRouter(prefix="/api/erp/ledger", tags=["ledger"])

_books = require(Permission.FEE_MANAGE)

ACC_TYPES = ("asset", "liability", "equity", "income", "expense")
VOUCHERS = ("receipt", "payment", "journal", "contra")
# Accounts that carry a debit balance; the rest carry a credit balance.
DEBIT_NATURE = {"asset", "expense"}

# The chart a school starts with. The rows with a system key are the ones the
# automatic postings use, and are put back if missing; the others are offered once,
# when the school has no accounts yet, and are the school's to rename or disable.
DEFAULT_CHART: list[tuple[str | None, str, str, str, str, bool]] = [
    # system_key, code, name, type, group, cash/bank
    ("cash", "1001", "Cash in Hand", "asset", "Cash & Bank", True),
    ("bank", "1002", "Bank Account", "asset", "Cash & Bank", True),
    (None, "1201", "Staff Advances & Loans", "asset", "Loans & Advances", False),
    (None, "1301", "Furniture & Equipment", "asset", "Fixed Assets", False),
    (None, "1302", "Buildings", "asset", "Fixed Assets", False),
    (None, "1303", "Vehicles", "asset", "Fixed Assets", False),
    ("statutory", "2001", "Statutory Dues Payable (PF / ESI / TDS)", "liability", "Current Liabilities", False),
    (None, "2002", "Sundry Creditors", "liability", "Current Liabilities", False),
    ("salary_other_ded", "2004", "Other Salary Deductions", "liability", "Current Liabilities", False),
    ("imprest", "2005", "Student Imprest Deposits", "liability", "Current Liabilities", False),
    (None, "2003", "Fees Received in Advance", "liability", "Current Liabilities", False),
    (None, "2101", "Loans Taken", "liability", "Loans", False),
    (None, "3001", "Capital Fund", "equity", "Capital", False),
    ("opening_diff", "3002", "Opening Balance Difference", "equity", "Capital", False),
    ("fee_income", "4001", "Fee Income", "income", "Fee Income", False),
    ("admission_income", "4002", "Admission & Registration Fees", "income", "Fee Income", False),
    ("other_income", "4101", "Other Income", "income", "Other Income", False),
    (None, "4102", "Donations & Grants", "income", "Other Income", False),
    ("salary", "5001", "Salaries & Wages", "expense", "Staff Costs", False),
    ("employer_contrib", "5002", "Employer PF & ESI Contribution", "expense", "Staff Costs", False),
    (None, "5101", "Rent", "expense", "Running Costs", False),
    (None, "5102", "Electricity & Water", "expense", "Running Costs", False),
    (None, "5103", "Repairs & Maintenance", "expense", "Running Costs", False),
    (None, "5104", "Transport Running Costs", "expense", "Running Costs", False),
    (None, "5105", "Stationery & Printing", "expense", "Running Costs", False),
    # Its spending is what the owner dashboard counts as the cost of getting admissions.
    ("marketing", "5106", "Advertising & Admission Marketing", "expense", "Running Costs", False),
    ("misc_expense", "5199", "Miscellaneous Expenses", "expense", "Running Costs", False),
]

# Where an account made from a Finance screen record gets its code.
_CODE_RANGE = {"cash_bank": (1010, 1199), "income": (4200, 4999), "expense": (5200, 5998)}


# --------------------------------------------------------------------------- schemas

class AccountIn(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=120)
    acc_type: str = Field(pattern=r"^(asset|liability|equity|income|expense)$")
    group_name: str = Field(default="", max_length=60)
    is_cash_bank: bool = False
    opening_debit: Decimal = Field(default=Decimal(0), ge=0)
    opening_credit: Decimal = Field(default=Decimal(0), ge=0)
    opening_date: date_cls | None = None


_OPENING_MAX = Decimal("1000000000000")  # one lakh crore: anything larger is a typo


def check_opening(amount: Decimal | None, on: date_cls | None) -> None:
    """An opening balance says how much and as of when (Principal BUG-86): an
    amount needs its date, the date cannot be in the future, and the amount is
    a plausible figure. Saving 50,000 with no date left the books unable to say
    which year it opened."""
    amt = Decimal(amount or 0)
    if amt > _OPENING_MAX:
        raise ValidationError("That opening balance is too large; check the amount.")
    if amt and on is None:
        raise ValidationError("Give the date the opening balance is as of.")
    if on is not None and on > school_now().date():
        raise ValidationError("The opening balance date cannot be in the future.")


def opening_changed(vals: dict, stored, fields=("opening_debit", "opening_credit", "opening_date")) -> bool:
    """Whether an account edit changes its opening balance (amounts compared
    as amounts: 0 and 0.00 are the same)."""
    for k in fields:
        if k not in vals:
            continue
        new, old = vals[k], getattr(stored, k)
        if k == "opening_date":
            if new != old:
                return True
        elif Decimal(str(new or 0)) != Decimal(str(old or 0)):
            return True
    return False


class AccountPatch(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=20)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    acc_type: str | None = Field(default=None, pattern=r"^(asset|liability|equity|income|expense)$")
    group_name: str | None = Field(default=None, max_length=60)
    is_cash_bank: bool | None = None
    opening_debit: Decimal | None = Field(default=None, ge=0)
    opening_credit: Decimal | None = Field(default=None, ge=0)
    opening_date: date_cls | None = None
    active: bool | None = None


class LineIn(BaseModel):
    account_id: str
    debit: Decimal = Field(default=Decimal(0), ge=0)
    credit: Decimal = Field(default=Decimal(0), ge=0)
    memo: str | None = Field(default=None, max_length=500)


class EntryIn(BaseModel):
    voucher_type: str = Field(pattern=r"^(receipt|payment|journal|contra)$")
    entry_date: date_cls
    narration: str = Field(default="", max_length=2000)
    reference: str | None = Field(default=None, max_length=80)
    lines: list[LineIn] = Field(min_length=2, max_length=100)


class ClearIn(BaseModel):
    cleared_on: date_cls | None = None
    bank_ref: str | None = Field(default=None, max_length=80)


# --------------------------------------------------------------------------- helpers

def _f(v: Any) -> float:
    return round(float(v or 0), 2)


def _iso(v: Any) -> str | None:
    return v.isoformat() if v else None


async def _lock(db: AsyncSession, school_id: str) -> None:
    """One writer per school at a time: entry numbers and the sync must not race."""
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"ledger:{school_id}"})


async def _ensure_chart(db: AsyncSession, school_id: str) -> dict[str, str]:
    """The system accounts by key, creating any that are missing (and the whole default
    chart for a school with no accounts at all)."""
    have = (await db.execute(text("SELECT id::text, system_key FROM ledger_accounts"))).all()
    keys = {r.system_key: r.id for r in have if r.system_key}
    fresh = not have
    codes = {r[0] for r in (await db.execute(text("SELECT code FROM ledger_accounts"))).all()}
    by_name = {r.name.lower(): r for r in (await db.execute(text(
        "SELECT id::text, name, system_key FROM ledger_accounts"))).all()}
    for key, code, name, typ, group, cb in DEFAULT_CHART:
        if key is None and not fresh:
            continue
        if key is not None and key in keys:
            continue
        # An account the school already has under this name (offered once as an
        # ordinary account) becomes the system one rather than getting a twin.
        twin = by_name.get(name.lower()) if key else None
        if twin is not None and not twin.system_key:
            await db.execute(text("UPDATE ledger_accounts SET system_key = :k, updated_at = now() WHERE id = CAST(:id AS uuid)"),
                             {"k": key, "id": twin.id})
            keys[key] = twin.id
            continue
        while code in codes:  # a school that used this code for something else
            code = str(int(code) + 1)
        row = (await db.execute(text(
            "INSERT INTO ledger_accounts (school_id, code, name, acc_type, group_name, is_cash_bank, system_key) "
            "VALUES (:s, :c, :n, :t, :g, :cb, :k) RETURNING id::text"
        ), {"s": school_id, "c": code, "n": name, "t": typ, "g": group, "cb": cb, "k": key})).one()
        codes.add(code)
        if key:
            keys[key] = row.id
    return keys


async def _next_code(db: AsyncSession, kind: str) -> str:
    lo, hi = _CODE_RANGE[kind]
    used = {r[0] for r in (await db.execute(text("SELECT code FROM ledger_accounts"))).all()}
    for n in range(lo, hi + 1):
        if str(n) not in used:
            return str(n)
    n = hi + 1
    while str(n) in used:
        n += 1
    return str(n)


class _Accounts:
    """Finds (or makes) the ledger account a Finance screen record refers to by name."""

    def __init__(self, db: AsyncSession, school_id: str, keys: dict[str, str]):
        self.db, self.school_id, self.keys = db, school_id, keys
        self.by_source: dict[str, str] = {}

    async def load(self) -> None:
        rows = (await self.db.execute(text(
            "SELECT id::text, source_key FROM ledger_accounts WHERE source_key IS NOT NULL"
        ))).all()
        self.by_source = {r.source_key: r.id for r in rows}

    async def _make(self, source_key: str, name: str, typ: str, group: str, cash_bank: bool, kind: str) -> str:
        code = await _next_code(self.db, kind)
        row = (await self.db.execute(text(
            "INSERT INTO ledger_accounts (school_id, code, name, acc_type, group_name, is_cash_bank, source_key) "
            "VALUES (:s, :c, :n, :t, :g, :cb, :k) RETURNING id::text"
        ), {"s": self.school_id, "c": code, "n": name[:120], "t": typ, "g": group, "cb": cash_bank, "k": source_key})).one()
        self.by_source[source_key] = row.id
        return row.id

    async def money(self, name: str) -> str:
        """A Finance screen's account ("Cash", "SBI Current"). "Cash" is the cash in hand."""
        nm = (name or "").strip()
        if not nm or nm.lower() == "cash":
            return self.keys["cash"]
        sk = f"fin-account:{nm.lower()}"
        return self.by_source.get(sk) or await self._make(sk, nm, "asset", "Cash & Bank", True, "cash_bank")

    async def head(self, kind: str, name: str) -> str:
        nm = (name or "").strip()
        if not nm:
            return self.keys["other_income" if kind == "income" else "misc_expense"]
        sk = f"fin-head:{kind}:{nm.lower()}"
        if sk in self.by_source:
            return self.by_source[sk]
        group = "Other Income" if kind == "income" else "Running Costs"
        return await self._make(sk, nm, kind, group, False, kind)


def _hash(spec: dict) -> str:
    return hashlib.sha256(json.dumps(spec, sort_keys=True, default=str).encode()).hexdigest()


async def _next_no(db: AsyncSession) -> int:
    return int((await db.execute(text("SELECT COALESCE(MAX(entry_no), 0) FROM journal_entries"))).scalar_one()) + 1


async def _insert_lines(db: AsyncSession, school_id: str, entry_id: str, lines: list[tuple[str, float, float, str | None]]) -> None:
    for acc, dr, cr, memo in lines:
        await db.execute(text(
            "INSERT INTO journal_lines (school_id, entry_id, account_id, debit, credit, memo) "
            "VALUES (:s, :e, :a, :d, :c, :m)"
        ), {"s": school_id, "e": entry_id, "a": acc, "d": dr, "c": cr, "m": memo})


async def _sync(db: AsyncSession, school_id: str) -> dict[str, int]:
    """Post, re-post or remove the automatic entries so they match their sources."""
    await _lock(db, school_id)
    keys = await _ensure_chart(db, school_id)
    accs = _Accounts(db, school_id, keys)
    await accs.load()
    want: dict[tuple[str, str], dict] = {}

    def add(stype: str, sid: str, when: Any, vtype: str, narration: str, ref: str | None, lines: list) -> None:
        if not lines or sum(dr for _, dr, _c, _m in lines) <= 0:
            return
        want[(stype, sid)] = {"date": str(when), "type": vtype, "narration": narration[:2000], "ref": (ref or None) and ref[:80], "lines": lines}

    # Fee payments: money in, by how it was paid.
    for r in (await db.execute(text(
        "SELECT p.id::text, p.amount, p.method, p.reference, p.receipt_no, "
        "COALESCE(p.paid_on, p.created_at::date) AS d, i.student_name, i.title "
        "FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.status = 'success' AND p.amount > 0"
    ))).all():
        amt = _f(r.amount)
        money = keys["cash" if (r.method or "").lower() == "cash" else "bank"]
        who = r.student_name or "student"
        add("fee_payment", r.id, r.d, "receipt", f"Fee received from {who}: {r.title}", r.receipt_no or r.reference,
            [(money, amt, 0.0, r.method), (keys["fee_income"], 0.0, amt, r.title)])

    # Fee refunds paid out.
    for r in (await db.execute(text(
        "SELECT f.id::text, f.amount, f.method, f.reference, f.refund_no, f.reason, "
        "COALESCE(f.paid_on, f.approved_on, f.created_at::date) AS d, i.student_name "
        "FROM fee_refunds f JOIN invoices i ON i.id = f.invoice_id WHERE f.status = 'paid' AND f.amount > 0"
    ))).all():
        amt = _f(r.amount)
        money = keys["cash" if (r.method or "").lower() == "cash" else "bank"]
        add("fee_refund", r.id, r.d, "payment", f"Fee refunded to {r.student_name or 'student'}: {r.reason}", r.refund_no or r.reference,
            [(keys["fee_income"], amt, 0.0, "Refund"), (money, 0.0, amt, r.method)])

    # Money taken during admission (form, registration, seat confirmation), before the
    # child is a student.
    for r in (await db.execute(text(
        "SELECT id::text, amount, method, reference, receipt_no, kind, paid_on, applicant_name "
        "FROM admission_payments WHERE status = 'paid' AND amount > 0"
    ))).all():
        amt = _f(r.amount)
        money = keys["cash" if (r.method or "").lower() == "cash" else "bank"]
        what = {"form": "Application form fee", "registration": "Registration fee", "seat": "Seat confirmation"}.get(r.kind, "Admission payment")
        add("admission_payment", r.id, r.paid_on, "receipt", f"{what} from {r.applicant_name}", r.receipt_no,
            [(money, amt, 0.0, r.method), (keys["admission_income"], 0.0, amt, what)])

    # Student imprest accounts: deposits are money held for the family until used;
    # a charge uses it (the school's income); a refund gives it back.
    try:
        async with db.begin_nested():
            imprest_rows = (await db.execute(text(
                "SELECT id::text, kind, amount, method, reference, receipt_no, description, entry_date, student_name "
                "FROM imprest_entries WHERE status = 'posted' AND amount > 0"
            ))).all()
    except Exception:  # noqa: BLE001 - payment-service not migrated yet
        imprest_rows = []
    for r in imprest_rows:
        amt = _f(r.amount)
        money = keys["cash" if (r.method or "").lower() == "cash" else "bank"]
        who = r.student_name or "student"
        if r.kind == "deposit":
            add("imprest", r.id, r.entry_date, "receipt", f"Imprest deposit for {who}", r.receipt_no or r.reference,
                [(money, amt, 0.0, r.method), (keys["imprest"], 0.0, amt, who)])
        elif r.kind == "charge":
            add("imprest", r.id, r.entry_date, "journal", f"Imprest charge for {who}: {r.description or ''}".strip(": "), r.reference,
                [(keys["imprest"], amt, 0.0, who), (keys["other_income"], 0.0, amt, r.description)])
        else:
            add("imprest", r.id, r.entry_date, "payment", f"Imprest refund to {who}", r.reference,
                [(keys["imprest"], amt, 0.0, who), (money, 0.0, amt, r.method)])

    # Paid payslips: the net pay leaves the bank. A payslip made under the payroll
    # rules is posted head by head: the gross and the employer's PF / ESI are
    # expenses; what was deducted and the employer's share are owed to the PF, ESI
    # and tax authorities until they are paid over.
    for r in (await db.execute(text(
        "SELECT p.id::text, p.net, p.gross, p.deductions, p.lines, p.employer, p.month, p.paid_at, s.first_name, s.last_name "
        "FROM payslips p JOIN staff s ON s.id = p.staff_id WHERE p.status = 'paid' AND p.net > 0"
    ))).all():
        amt = _f(r.net)
        when = r.paid_at.date() if r.paid_at else date_cls.fromisoformat(f"{r.month}-28")
        name = f"{r.first_name} {r.last_name or ''}".strip()
        if r.lines:
            gross = _f(r.gross)
            other = round(sum(_f(x.get("amount")) for x in r.lines if x.get("kind") == "deduction" and x.get("code") == "other_deductions"), 2)
            statutory = round(sum(_f(x.get("amount")) for x in r.lines if x.get("kind") == "deduction" and x.get("code") != "other_deductions"), 2)
            er = r.employer or {}
            er_total = round(_f(er.get("pf_total")) + _f(er.get("esi")), 2)
            lines = [(keys["salary"], gross, 0.0, name)]
            if er_total:
                lines.append((keys["employer_contrib"], er_total, 0.0, "Employer PF / ESI"))
            lines.append((keys["bank"], 0.0, amt, None))
            if round(statutory + er_total, 2):
                lines.append((keys["statutory"], 0.0, round(statutory + er_total, 2), "PF, ESI, PT, TDS and employer share"))
            if other:
                lines.append((keys["salary_other_ded"], 0.0, other, "Other deductions"))
            add("payslip", r.id, when, "payment", f"Salary for {r.month}: {name}", None, lines)
        else:
            add("payslip", r.id, when, "payment", f"Salary for {r.month}: {name}", None,
                [(keys["salary"], amt, 0.0, name), (keys["bank"], 0.0, amt, None)])

    # The Finance screens' records (Create Finance Account, Record Income / Expense,
    # Account Balance Transfer). Accounts first, so their opening balances are set.
    recs = (await db.execute(text(
        "SELECT id::text, module, data FROM module_records "
        "WHERE module IN ('fin-account','fin-income','fin-expense','fin-transfer')"
    ))).all()
    for r in recs:
        if r.module != "fin-account":
            continue
        d = r.data or {}
        acc = await accs.money(str(d.get("name") or ""))
        bal = _f(d.get("balance"))
        await db.execute(text(
            "UPDATE ledger_accounts SET opening_debit = :od, opening_credit = :oc, opening_date = :dt, "
            "source_key = COALESCE(source_key, :sk), updated_at = now() WHERE id = :id"
        ), {"od": max(bal, 0), "oc": max(-bal, 0), "dt": _date_or_none(d.get("startDate")),
            "sk": f"fin-account:{str(d.get('name') or '').strip().lower()}", "id": acc})
    live = {f"fin-account:{str((r.data or {}).get('name') or '').strip().lower()}" for r in recs if r.module == "fin-account"}
    for sk in [k for k in accs.by_source if k.startswith("fin-account:") and k not in live]:
        await db.execute(text(
            "UPDATE ledger_accounts SET opening_debit = 0, opening_credit = 0, opening_date = NULL, updated_at = now() "
            "WHERE source_key = :sk AND (opening_debit <> 0 OR opening_credit <> 0)"
        ), {"sk": sk})
    for r in recs:
        d = r.data or {}
        amt = _f(d.get("amount"))
        if amt <= 0:
            continue
        if r.module == "fin-income":
            money, head = await accs.money(str(d.get("account") or "")), await accs.head("income", str(d.get("head") or ""))
            add("fin_income", r.id, _date_or_today(d.get("date")), "receipt",
                f"Income: {d.get('head') or 'Other'}{' from ' + str(d['from']) if d.get('from') else ''}", None,
                [(money, amt, 0.0, d.get("remarks") or None), (head, 0.0, amt, None)])
        elif r.module == "fin-expense":
            money, head = await accs.money(str(d.get("account") or "")), await accs.head("expense", str(d.get("head") or ""))
            add("fin_expense", r.id, _date_or_today(d.get("date")), "payment",
                f"Expense: {d.get('head') or 'Miscellaneous'}{' for ' + str(d['for']) if d.get('for') else ''}",
                str(d["voucherNo"]) if d.get("voucherNo") else None,
                [(head, amt, 0.0, d.get("remarks") or None), (money, 0.0, amt, None)])
        elif r.module == "fin-transfer":
            src, dst = await accs.money(str(d.get("from") or "")), await accs.money(str(d.get("to") or ""))
            if src == dst:
                continue
            add("fin_transfer", r.id, _date_or_today(d.get("valueDate") or d.get("createDate")), "contra",
                f"Transfer from {d.get('from')} to {d.get('to')}", None,
                [(dst, amt, 0.0, d.get("remarks") or None), (src, 0.0, amt, None)])

    have = {(r.source_type, r.source_id): (r.id, r.source_hash) for r in (await db.execute(text(
        "SELECT id::text, source_type, source_id, source_hash FROM journal_entries WHERE source_type = ANY(:st)"
    ), {"st": list(SYNCED)})).all()}
    counts = {"posted": 0, "updated": 0, "removed": 0}
    for key, (eid, _h) in have.items():
        if key not in want:
            await db.execute(text("DELETE FROM journal_entries WHERE id = :id"), {"id": eid})
            counts["removed"] += 1
    nxt = await _next_no(db)
    for key in sorted(want, key=lambda k: (want[k]["date"], k)):
        spec = want[key]
        h = _hash(spec)
        if key in have:
            eid, old = have[key]
            if old == h:
                continue
            await db.execute(text(
                "UPDATE journal_entries SET entry_date = :d, voucher_type = :t, narration = :n, reference = :r, "
                "source_hash = :h, updated_at = now() WHERE id = :id"
            ), {"d": date_cls.fromisoformat(spec["date"]), "t": spec["type"], "n": spec["narration"], "r": spec["ref"], "h": h, "id": eid})
            # A re-post keeps a bank line's reconciliation when the same account is still on it.
            ticks = {r.a: (r.cleared_on, r.bank_ref) for r in (await db.execute(text(
                "SELECT account_id::text AS a, cleared_on, bank_ref FROM journal_lines WHERE entry_id = :id AND cleared_on IS NOT NULL"
            ), {"id": eid})).all()}
            await db.execute(text("DELETE FROM journal_lines WHERE entry_id = :id"), {"id": eid})
            await _insert_lines(db, school_id, eid, spec["lines"])
            for acc, (on, ref) in ticks.items():
                await db.execute(text(
                    "UPDATE journal_lines SET cleared_on = :d, bank_ref = :r WHERE entry_id = :id AND account_id = CAST(:a AS uuid)"
                ), {"d": on, "r": ref, "id": eid, "a": acc})
            counts["updated"] += 1
            continue
        eid = (await db.execute(text(
            "INSERT INTO journal_entries (school_id, entry_no, entry_date, voucher_type, narration, reference, "
            "source_type, source_id, source_hash) VALUES (:s, :no, :d, :t, :n, :r, :st, :sid, :h) RETURNING id::text"
        ), {"s": school_id, "no": nxt, "d": date_cls.fromisoformat(spec["date"]), "t": spec["type"], "n": spec["narration"],
            "r": spec["ref"], "st": key[0], "sid": key[1], "h": h})).scalar_one()
        nxt += 1
        await _insert_lines(db, school_id, eid, spec["lines"])
        counts["posted"] += 1
    return counts


def _date_or_none(v: Any) -> date_cls | None:
    try:
        return date_cls.fromisoformat(str(v)[:10]) if v else None
    except ValueError:
        return None


def _date_or_today(v: Any) -> date_cls:
    return _date_or_none(v) or date_cls.today()


SOURCE_LABEL = {
    "fee_payment": "Fee payment", "fee_refund": "Fee refund", "payslip": "Payslip",
    "fin_income": "Record Income", "fin_expense": "Record Expense", "fin_transfer": "Balance Transfer",
    "tally": "Tally import", "admission_payment": "Admission payment", "imprest": "Imprest account",
}
# The sources _sync keeps in step with their records. Anything else with a source (a Tally import) is
# the school's own entry once it is in, and is corrected by reversing it like a voucher.
SYNCED = ("fee_payment", "fee_refund", "payslip", "fin_income", "fin_expense", "fin_transfer", "admission_payment", "imprest")


async def _accounts(db: AsyncSession) -> list[Any]:
    return (await db.execute(text(
        "SELECT id::text, code, name, acc_type, group_name, is_cash_bank, opening_debit, opening_credit, "
        "opening_date, system_key, source_key, active FROM ledger_accounts ORDER BY code"
    ))).all()


async def _movements(db: AsyncSession, upto: date_cls | None = None, since: date_cls | None = None) -> dict[str, tuple[float, float]]:
    """Debit and credit totals per account over a period of entry dates."""
    sql = ("SELECT l.account_id::text AS a, COALESCE(SUM(l.debit),0) AS dr, COALESCE(SUM(l.credit),0) AS cr "
           "FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE TRUE")
    p: dict[str, Any] = {}
    if upto:
        sql += " AND e.entry_date <= :upto"
        p["upto"] = upto
    if since:
        sql += " AND e.entry_date >= :since"
        p["since"] = since
    rows = (await db.execute(text(sql + " GROUP BY l.account_id"), p)).all()
    return {r.a: (_f(r.dr), _f(r.cr)) for r in rows}


def _opening_diff(accts: list[Any]) -> float:
    """Opening balances that do not balance: debit minus credit across the chart."""
    return round(sum(_f(a.opening_debit) - _f(a.opening_credit) for a in accts), 2)


def _account_out(a: Any, dr: float, cr: float, diff: float = 0.0) -> dict:
    od, oc = _f(a.opening_debit), _f(a.opening_credit)
    if a.system_key == "opening_diff" and diff:
        # The balancing figure for opening balances the school entered that do not
        # balance; shown on this account so the trial balance still agrees.
        od, oc = od + max(-diff, 0), oc + max(diff, 0)
    net = od - oc + dr - cr  # positive = debit balance
    return {
        "id": a.id, "code": a.code, "name": a.name, "acc_type": a.acc_type, "group_name": a.group_name,
        "is_cash_bank": a.is_cash_bank, "opening_debit": od, "opening_credit": oc, "opening_date": _iso(a.opening_date),
        "system": bool(a.system_key), "from_finance": bool(a.source_key), "active": a.active,
        # Which Finance-screen account this is ("cash" for cash in hand), so those
        # screens can show the ledger's balance, fee receipts and salaries included.
        "finance_key": (a.source_key[len("fin-account:"):] if (a.source_key or "").startswith("fin-account:")
                        else "cash" if a.system_key == "cash" else None),
        "debit": dr, "credit": cr, "balance": round(net, 2),
        "balance_side": "Dr" if net > 0 else "Cr" if net < 0 else "",
    }


# --------------------------------------------------------------------------- accounts

@router.get("/accounts")
async def list_accounts(
    as_of: date_cls | None = None,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The chart of accounts with each account's balance (today, or as of a date)."""
    await _sync(db, active_school_id(principal))
    accts = await _accounts(db)
    mv = await _movements(db, upto=as_of)
    diff = _opening_diff(accts)
    return [_account_out(a, *mv.get(a.id, (0.0, 0.0)), diff=diff) for a in accts]


@router.post("/accounts", status_code=status.HTTP_201_CREATED)
async def create_account(
    body: AccountIn,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    sid = active_school_id(principal)
    await _lock(db, sid)
    await _ensure_chart(db, sid)
    if (await db.execute(text("SELECT 1 FROM ledger_accounts WHERE code = :c"), {"c": body.code.strip()})).first():
        raise ValidationError(f"Code {body.code} is already used by another account")
    if body.opening_debit and body.opening_credit:
        raise ValidationError("An opening balance is either a debit or a credit, not both")
    check_opening(body.opening_debit or body.opening_credit, body.opening_date)
    row = (await db.execute(text(
        "INSERT INTO ledger_accounts (school_id, code, name, acc_type, group_name, is_cash_bank, "
        "opening_debit, opening_credit, opening_date) VALUES (:s, :c, :n, :t, :g, :cb, :od, :oc, :dt) "
        "RETURNING id::text, code, name, acc_type, group_name, is_cash_bank, opening_debit, opening_credit, "
        "opening_date, system_key, source_key, active"
    ), {"s": sid, "c": body.code.strip(), "n": body.name.strip(), "t": body.acc_type, "g": body.group_name.strip(),
        "cb": body.is_cash_bank and body.acc_type == "asset", "od": body.opening_debit, "oc": body.opening_credit,
        "dt": body.opening_date})).one()
    return _account_out(row, 0.0, 0.0)


@router.patch("/accounts/{account_id}")
async def update_account(
    account_id: str,
    body: AccountPatch,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    await _lock(db, active_school_id(principal))
    a = (await db.execute(text(
        "SELECT id::text, system_key, source_key, acc_type, opening_debit, opening_credit, opening_date FROM ledger_accounts WHERE id = :id"
    ), {"id": account_id})).first()
    if a is None:
        raise NotFoundError("Account not found")
    vals = body.model_dump(exclude_unset=True)
    # The edit form sends the opening fields on every save; they are judged only
    # when one of them changes, so renaming an account opened before the rule works.
    opening_moved = opening_changed(vals, a)
    if opening_moved:
        debit = vals.get("opening_debit", a.opening_debit) or 0
        credit = vals.get("opening_credit", a.opening_credit) or 0
        if debit and credit:
            raise ValidationError("An opening balance is either a debit or a credit, not both")
        check_opening(debit or credit, vals.get("opening_date", a.opening_date))
    if a.system_key and vals.get("active") is False:
        raise ValidationError("This account is used for automatic postings and cannot be disabled")
    if a.system_key and "acc_type" in vals and vals["acc_type"] != a.acc_type:
        raise ValidationError("This account is used for automatic postings; its type cannot change")
    if a.source_key and a.source_key.startswith("fin-account:") and opening_changed(vals, a, ("opening_debit", "opening_credit")):
        raise ValidationError("This account's opening balance comes from Finance > Create Finance Account; change it there")
    if "acc_type" in vals and vals["acc_type"] != a.acc_type:
        used = (await db.execute(text("SELECT 1 FROM journal_lines WHERE account_id = :id LIMIT 1"), {"id": account_id})).first()
        if used:
            raise ValidationError("This account already has entries; its type cannot change")
    if "code" in vals:
        vals["code"] = vals["code"].strip()
        clash = (await db.execute(text("SELECT 1 FROM ledger_accounts WHERE code = :c AND id <> :id"), {"c": vals["code"], "id": account_id})).first()
        if clash:
            raise ValidationError(f"Code {vals['code']} is already used by another account")
    if not vals:
        raise ValidationError("Nothing to change")
    sets = ", ".join(f"{k} = :{k}" for k in vals)
    row = (await db.execute(text(
        f"UPDATE ledger_accounts SET {sets}, updated_at = now() WHERE id = :id "
        "RETURNING id::text, code, name, acc_type, group_name, is_cash_bank, opening_debit, opening_credit, "
        "opening_date, system_key, source_key, active"
    ), {**vals, "id": account_id})).one()
    mv = await _movements(db)
    return _account_out(row, *mv.get(row.id, (0.0, 0.0)))


# --------------------------------------------------------------------------- vouchers

async def _entries(db: AsyncSession, where: str, params: dict, limit: int | None = None, offset: int = 0) -> list[dict]:
    sql = (
        "SELECT e.id::text, e.entry_no, e.entry_date, e.voucher_type, e.narration, e.reference, e.source_type, "
        "e.reverses_id::text AS reverses_id, e.reversed, e.created_at "
        f"FROM journal_entries e WHERE {where} ORDER BY e.entry_date DESC, e.entry_no DESC"
    )
    if limit:
        sql += " LIMIT :lim OFFSET :off"
        params = {**params, "lim": limit, "off": offset}
    heads = (await db.execute(text(sql), params)).all()
    if not heads:
        return []
    lines = (await db.execute(text(
        "SELECT l.id::text, l.entry_id::text AS e, l.account_id::text AS a, a.code, a.name, l.debit, l.credit, l.memo, "
        "l.cleared_on, l.bank_ref FROM journal_lines l JOIN ledger_accounts a ON a.id = l.account_id "
        "WHERE l.entry_id = ANY(CAST(:ids AS uuid[])) ORDER BY l.debit DESC, l.created_at"
    ), {"ids": [h.id for h in heads]})).all()
    by: dict[str, list[dict]] = {}
    for ln in lines:
        by.setdefault(ln.e, []).append({
            "id": ln.id, "account_id": ln.a, "account_code": ln.code, "account_name": ln.name,
            "debit": _f(ln.debit), "credit": _f(ln.credit), "memo": ln.memo,
            "cleared_on": _iso(ln.cleared_on), "bank_ref": ln.bank_ref,
        })
    return [{
        "id": h.id, "entry_no": h.entry_no, "entry_date": _iso(h.entry_date), "voucher_type": h.voucher_type,
        "narration": h.narration, "reference": h.reference, "source_type": h.source_type,
        "source_label": SOURCE_LABEL.get(h.source_type or "", None), "automatic": h.source_type in SYNCED,
        "reverses_id": h.reverses_id, "reversed": h.reversed,
        "amount": round(sum(x["debit"] for x in by.get(h.id, [])), 2), "lines": by.get(h.id, []),
    } for h in heads]


@router.get("/entries")
async def list_entries(
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    voucher_type: str | None = None,
    account_id: str | None = None,
    source: str | None = Query(default=None, pattern=r"^(manual|automatic)$"),
    q: str | None = None,
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    await _sync(db, active_school_id(principal))
    where, p = ["TRUE"], {}
    if date_from:
        where.append("e.entry_date >= :f")
        p["f"] = date_from
    if date_to:
        where.append("e.entry_date <= :t")
        p["t"] = date_to
    if voucher_type:
        where.append("e.voucher_type = :vt")
        p["vt"] = voucher_type
    if account_id:
        where.append("EXISTS (SELECT 1 FROM journal_lines x WHERE x.entry_id = e.id AND x.account_id = CAST(:acc AS uuid))")
        p["acc"] = account_id
    if source == "manual":
        where.append("(e.source_type IS NULL OR NOT (e.source_type = ANY(:synced)))")
        p["synced"] = list(SYNCED)
    elif source == "automatic":
        where.append("e.source_type = ANY(:synced)")
        p["synced"] = list(SYNCED)
    if q and q.strip():
        where.append("(e.narration ILIKE :q OR e.reference ILIKE :q OR CAST(e.entry_no AS text) = :qn)")
        p["q"], p["qn"] = f"%{q.strip()}%", q.strip()
    w = " AND ".join(where)
    total = int((await db.execute(text(f"SELECT COUNT(*) FROM journal_entries e WHERE {w}"), p)).scalar_one())
    return {"total": total, "items": await _entries(db, w, p, limit, offset)}


@router.post("/entries", status_code=status.HTTP_201_CREATED)
async def create_entry(
    body: EntryIn,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    sid = active_school_id(principal)
    await _lock(db, sid)
    await _ensure_chart(db, sid)
    ids = list({ln.account_id for ln in body.lines})
    accts = {r.id: r for r in (await db.execute(text(
        "SELECT id::text, name, is_cash_bank, active FROM ledger_accounts WHERE id = ANY(CAST(:ids AS uuid[]))"
    ), {"ids": ids})).all()}
    dr = cr = Decimal(0)
    for ln in body.lines:
        a = accts.get(ln.account_id)
        if a is None:
            raise ValidationError("A line names an account that does not exist")
        if not a.active:
            raise ValidationError(f"{a.name} is disabled")
        if (ln.debit > 0) == (ln.credit > 0):
            raise ValidationError("Each line is either a debit or a credit, with an amount")
        dr += ln.debit
        cr += ln.credit
    if dr != cr:
        raise ValidationError(f"Debits ({dr}) and credits ({cr}) must be equal")
    cash = [accts[ln.account_id].is_cash_bank for ln in body.lines]
    if body.voucher_type == "receipt" and not any(c for c, ln in zip(cash, body.lines) if ln.debit > 0):
        raise ValidationError("A receipt brings money into a cash or bank account: debit one")
    if body.voucher_type == "payment" and not any(c for c, ln in zip(cash, body.lines) if ln.credit > 0):
        raise ValidationError("A payment takes money out of a cash or bank account: credit one")
    if body.voucher_type == "contra" and not all(cash):
        raise ValidationError("A contra moves money between cash and bank accounts only")
    no = await _next_no(db)
    eid = (await db.execute(text(
        "INSERT INTO journal_entries (school_id, entry_no, entry_date, voucher_type, narration, reference, "
        "created_by) VALUES (:s, :no, :d, :t, :n, :r, :by) RETURNING id::text"
    ), {"s": sid, "no": no, "d": body.entry_date, "t": body.voucher_type, "n": body.narration.strip(),
        "r": (body.reference or "").strip() or None, "by": principal.user_id})).scalar_one()
    await _insert_lines(db, sid, eid, [(ln.account_id, float(ln.debit), float(ln.credit), (ln.memo or "").strip() or None) for ln in body.lines])
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="ledger.voucher",
                       entity_type="journal_entry", entity_id=eid,
                       summary=f"{body.voucher_type.title()} voucher {no} for {dr} on {body.entry_date}")
    return (await _entries(db, "e.id = CAST(:id AS uuid)", {"id": eid}))[0]


@router.post("/entries/{entry_id}/reverse", status_code=status.HTTP_201_CREATED)
async def reverse_entry(
    entry_id: str,
    on: date_cls | None = None,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Undo a voucher with its mirror image, dated today unless told otherwise."""
    sid = active_school_id(principal)
    await _lock(db, sid)
    e = (await db.execute(text(
        "SELECT id::text, entry_no, voucher_type, narration, source_type, reverses_id, reversed "
        "FROM journal_entries WHERE id = CAST(:id AS uuid)"
    ), {"id": entry_id})).first()
    if e is None:
        raise NotFoundError("Entry not found")
    if e.source_type in SYNCED:
        raise ValidationError(f"This entry comes from a {SOURCE_LABEL.get(e.source_type, 'record')}; correct it there and the ledger follows")
    if e.reversed:
        raise ValidationError("This entry has already been reversed")
    if e.reverses_id:
        raise ValidationError("This entry is itself a reversal")
    lines = (await db.execute(text(
        "SELECT account_id::text AS a, debit, credit, memo FROM journal_lines WHERE entry_id = CAST(:id AS uuid)"
    ), {"id": entry_id})).all()
    no = await _next_no(db)
    rid = (await db.execute(text(
        "INSERT INTO journal_entries (school_id, entry_no, entry_date, voucher_type, narration, reverses_id, "
        "created_by) VALUES (:s, :no, :d, :t, :n, CAST(:rev AS uuid), :by) RETURNING id::text"
    ), {"s": sid, "no": no, "d": on or date_cls.today(), "t": e.voucher_type,
        "n": f"Reversal of entry {e.entry_no}: {e.narration}"[:2000], "rev": entry_id, "by": principal.user_id})).scalar_one()
    await _insert_lines(db, sid, rid, [(ln.a, _f(ln.credit), _f(ln.debit), ln.memo) for ln in lines])
    await db.execute(text("UPDATE journal_entries SET reversed = true, updated_at = now() WHERE id = CAST(:id AS uuid)"), {"id": entry_id})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="ledger.reverse",
                       entity_type="journal_entry", entity_id=entry_id, summary=f"Reversed entry {e.entry_no} with entry {no}")
    return (await _entries(db, "e.id = CAST(:id AS uuid)", {"id": rid}))[0]


# --------------------------------------------------------------------------- books

@router.get("/accounts/{account_id}/ledger")
async def account_ledger(
    account_id: str,
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """One account's entries in date order with a running balance (positive = debit)."""
    await _sync(db, active_school_id(principal))
    a = next((x for x in await _accounts(db) if x.id == account_id), None)
    if a is None:
        raise NotFoundError("Account not found")
    opening = _f(a.opening_debit) - _f(a.opening_credit)
    if date_from:
        before = await _movements(db, upto=date_cls.fromordinal(date_from.toordinal() - 1))
        dr, cr = before.get(account_id, (0.0, 0.0))
        opening += dr - cr
    sql = ("SELECT e.id::text AS e, e.entry_no, e.entry_date, e.voucher_type, e.narration, e.reference, e.source_type, "
           "l.debit, l.credit, l.memo FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id "
           "WHERE l.account_id = CAST(:a AS uuid)")
    p: dict[str, Any] = {"a": account_id}
    if date_from:
        sql += " AND e.entry_date >= :f"
        p["f"] = date_from
    if date_to:
        sql += " AND e.entry_date <= :t"
        p["t"] = date_to
    rows = (await db.execute(text(sql + " ORDER BY e.entry_date, e.entry_no"), p)).all()
    # Every other account on the same entry, for the "Particulars" column.
    others: dict[str, list[str]] = {}
    if rows:
        for r in (await db.execute(text(
            "SELECT l.entry_id::text AS e, a.name FROM journal_lines l JOIN ledger_accounts a ON a.id = l.account_id "
            "WHERE l.entry_id = ANY(CAST(:ids AS uuid[])) AND l.account_id <> CAST(:a AS uuid)"
        ), {"ids": list({r.e for r in rows}), "a": account_id})).all():
            others.setdefault(r.e, []).append(r.name)
    running, out, tdr, tcr = round(opening, 2), [], 0.0, 0.0
    for r in rows:
        dr, cr = _f(r.debit), _f(r.credit)
        running = round(running + dr - cr, 2)
        tdr, tcr = tdr + dr, tcr + cr
        out.append({
            "entry_id": r.e, "entry_no": r.entry_no, "entry_date": _iso(r.entry_date), "voucher_type": r.voucher_type,
            "particulars": ", ".join(sorted(set(others.get(r.e, [])))) or "—", "narration": r.narration,
            "reference": r.reference, "source_label": SOURCE_LABEL.get(r.source_type or "", None),
            "debit": dr, "credit": cr, "memo": r.memo, "balance": running,
        })
    return {
        "account": _account_out(a, 0.0, 0.0), "opening": round(opening, 2), "rows": out,
        "total_debit": round(tdr, 2), "total_credit": round(tcr, 2), "closing": running,
    }


@router.get("/trial-balance")
async def trial_balance(
    as_of: date_cls | None = None,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    await _sync(db, active_school_id(principal))
    accts = await _accounts(db)
    mv = await _movements(db, upto=as_of)
    diff = _opening_diff(accts)
    rows = []
    for a in accts:
        x = _account_out(a, *mv.get(a.id, (0.0, 0.0)), diff=diff)
        if not x["balance"] and not x["debit"] and not x["credit"]:
            continue
        rows.append({**x, "closing_debit": max(x["balance"], 0), "closing_credit": max(-x["balance"], 0)})
    td = round(sum(r["closing_debit"] for r in rows), 2)
    tc = round(sum(r["closing_credit"] for r in rows), 2)
    return {"as_of": _iso(as_of or date_cls.today()), "rows": rows, "total_debit": td, "total_credit": tc,
            "balanced": abs(td - tc) < 0.01, "opening_difference": diff}


@router.get("/balance-sheet")
async def balance_sheet(
    as_of: date_cls | None = None,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Assets against liabilities, capital and the surplus to date (income less expenditure)."""
    await _sync(db, active_school_id(principal))
    accts = await _accounts(db)
    mv = await _movements(db, upto=as_of)
    diff = _opening_diff(accts)
    sides: dict[str, list[dict]] = {t: [] for t in ACC_TYPES}
    for a in accts:
        x = _account_out(a, *mv.get(a.id, (0.0, 0.0)), diff=diff)
        sides[a.acc_type].append(x)
    surplus = round(-sum(x["balance"] for x in sides["income"]) - sum(x["balance"] for x in sides["expense"]), 2)

    def grp(items: list[dict], sign: int) -> list[dict]:
        out: dict[str, dict] = {}
        for x in items:
            amt = round(sign * x["balance"], 2)
            if not amt:
                continue
            g = out.setdefault(x["group_name"] or "Other", {"group": x["group_name"] or "Other", "total": 0.0, "accounts": []})
            g["accounts"].append({"id": x["id"], "code": x["code"], "name": x["name"], "amount": amt})
            g["total"] = round(g["total"] + amt, 2)
        return list(out.values())

    assets = grp(sides["asset"], 1)
    liabilities = grp(sides["liability"], -1)
    equity = grp(sides["equity"], -1)
    ta = round(sum(g["total"] for g in assets), 2)
    tl = round(sum(g["total"] for g in liabilities), 2)
    te = round(sum(g["total"] for g in equity), 2)
    return {
        "as_of": _iso(as_of or date_cls.today()), "assets": assets, "liabilities": liabilities, "equity": equity,
        "surplus": surplus, "total_assets": ta, "total_liabilities": tl, "total_equity": te,
        "total_liabilities_equity": round(tl + te + surplus, 2), "balanced": abs(ta - (tl + te + surplus)) < 0.01,
    }


@router.get("/income-expenditure")
async def income_expenditure(
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Income and expenditure over a period, by account, from the ledger."""
    await _sync(db, active_school_id(principal))
    accts = await _accounts(db)
    mv = await _movements(db, upto=date_to, since=date_from)
    inc, exp = [], []
    for a in accts:
        dr, cr = mv.get(a.id, (0.0, 0.0))
        if a.acc_type == "income" and round(cr - dr, 2):
            inc.append({"id": a.id, "code": a.code, "name": a.name, "group": a.group_name, "amount": round(cr - dr, 2)})
        elif a.acc_type == "expense" and round(dr - cr, 2):
            exp.append({"id": a.id, "code": a.code, "name": a.name, "group": a.group_name, "amount": round(dr - cr, 2)})
    ti, te = round(sum(x["amount"] for x in inc), 2), round(sum(x["amount"] for x in exp), 2)
    return {"from": _iso(date_from), "to": _iso(date_to), "income": inc, "expenditure": exp,
            "total_income": ti, "total_expenditure": te, "surplus": round(ti - te, 2)}


@router.get("/day-book")
async def day_book(
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Every entry of a day (or a run of days), and each cash and bank account's opening,
    money in, money out and closing over it."""
    await _sync(db, active_school_id(principal))
    d1 = date_from or date_cls.today()
    d2 = date_to or d1
    if d2 < d1:
        raise ValidationError("The end date is before the start date")
    accts = [a for a in await _accounts(db) if a.is_cash_bank]
    before = await _movements(db, upto=date_cls.fromordinal(d1.toordinal() - 1))
    during = await _movements(db, upto=d2, since=d1)
    cash = []
    for a in accts:
        o = _f(a.opening_debit) - _f(a.opening_credit)
        bdr, bcr = before.get(a.id, (0.0, 0.0))
        o = round(o + bdr - bcr, 2)
        dr, cr = during.get(a.id, (0.0, 0.0))
        if not (o or dr or cr):
            continue
        cash.append({"id": a.id, "code": a.code, "name": a.name, "opening": o, "money_in": dr, "money_out": cr, "closing": round(o + dr - cr, 2)})
    items = await _entries(db, "e.entry_date BETWEEN :d1 AND :d2", {"d1": d1, "d2": d2})
    items.sort(key=lambda e: (e["entry_date"], e["entry_no"]))
    by_type: dict[str, float] = {}
    for e in items:
        by_type[e["voucher_type"]] = round(by_type.get(e["voucher_type"], 0) + e["amount"], 2)
    return {"from": _iso(d1), "to": _iso(d2), "entries": items, "cash_bank": cash, "by_voucher_type": by_type}


@router.get("/accounts/{account_id}/reconciliation")
async def reconciliation(
    account_id: str,
    as_of: date_cls | None = None,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """A bank account's lines up to a date, cleared or not, and the balance the bank
    should show: the books' balance less what has not reached the bank yet."""
    await _sync(db, active_school_id(principal))
    a = next((x for x in await _accounts(db) if x.id == account_id), None)
    if a is None:
        raise NotFoundError("Account not found")
    if not a.is_cash_bank:
        raise ValidationError("Only cash and bank accounts are reconciled")
    upto = as_of or date_cls.today()
    rows = (await db.execute(text(
        "SELECT l.id::text, e.entry_no, e.entry_date, e.voucher_type, e.narration, e.reference, l.debit, l.credit, "
        "l.cleared_on, l.bank_ref FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id "
        "WHERE l.account_id = CAST(:a AS uuid) AND e.entry_date <= :t ORDER BY e.entry_date, e.entry_no"
    ), {"a": account_id, "t": upto})).all()
    opening = _f(a.opening_debit) - _f(a.opening_credit)
    book = opening + sum(_f(r.debit) - _f(r.credit) for r in rows)
    pend_in = sum(_f(r.debit) for r in rows if not r.cleared_on or r.cleared_on > upto)
    pend_out = sum(_f(r.credit) for r in rows if not r.cleared_on or r.cleared_on > upto)
    return {
        "account": _account_out(a, 0.0, 0.0), "as_of": _iso(upto), "opening": round(opening, 2),
        "book_balance": round(book, 2), "uncleared_in": round(pend_in, 2), "uncleared_out": round(pend_out, 2),
        "bank_balance": round(book - pend_in + pend_out, 2),
        "lines": [{
            "id": r.id, "entry_no": r.entry_no, "entry_date": _iso(r.entry_date), "voucher_type": r.voucher_type,
            "narration": r.narration, "reference": r.reference, "debit": _f(r.debit), "credit": _f(r.credit),
            "cleared_on": _iso(r.cleared_on), "bank_ref": r.bank_ref,
        } for r in rows],
    }


@router.patch("/lines/{line_id}/clear")
async def clear_line(
    line_id: str,
    body: ClearIn,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Mark a bank line cleared on the date the statement shows it (or not, with no date)."""
    row = (await db.execute(text(
        "UPDATE journal_lines l SET cleared_on = :d, bank_ref = :r, updated_at = now() "
        "FROM ledger_accounts a WHERE l.id = CAST(:id AS uuid) AND a.id = l.account_id AND a.is_cash_bank "
        "RETURNING l.id::text, l.cleared_on, l.bank_ref"
    ), {"d": body.cleared_on, "r": ((body.bank_ref or "").strip() or None) if body.cleared_on else None, "id": line_id})).first()
    if row is None:
        raise NotFoundError("No cash or bank line with that id")
    return {"id": row.id, "cleared_on": _iso(row.cleared_on), "bank_ref": row.bank_ref}


@router.post("/sync")
async def sync_now(
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Bring the automatic entries up to date now (every book does this when read)."""
    return await _sync(db, active_school_id(principal))


# --------------------------------------------------------------------------- Tally import

# Tally's predefined groups, by the type of account they hold. A ledger under a group
# the school made itself is typed by the predefined group that group sits under, when
# the export includes the group; otherwise the school picks the type on the preview.
TALLY_GROUP_TYPE: dict[str, str] = {
    "bank accounts": "asset", "cash-in-hand": "asset", "current assets": "asset", "fixed assets": "asset",
    "investments": "asset", "loans & advances (asset)": "asset", "deposits (asset)": "asset",
    "stock-in-hand": "asset", "sundry debtors": "asset", "misc. expenses (asset)": "asset",
    "current liabilities": "liability", "duties & taxes": "liability", "provisions": "liability",
    "sundry creditors": "liability", "loans (liability)": "liability", "secured loans": "liability",
    "unsecured loans": "liability", "bank od a/c": "liability", "bank occ a/c": "liability",
    "suspense a/c": "liability", "branch / divisions": "liability",
    "capital account": "equity", "reserves & surplus": "equity",
    "direct incomes": "income", "indirect incomes": "income", "sales accounts": "income",
    "direct expenses": "expense", "indirect expenses": "expense", "purchase accounts": "expense",
}
TALLY_CASH_GROUPS = {"bank accounts", "cash-in-hand", "bank od a/c", "bank occ a/c"}
TALLY_VOUCHER = {"receipt": "receipt", "payment": "payment", "contra": "contra"}
# Control characters Tally writes as character references, which XML does not allow.
_BAD_CHARREF = re.compile(r"&#(?:x0*[0-8bcef]|x0*1[0-9a-f]|0*(?:[0-8]|1[124-9]|2[0-9]|3[01]));", re.I)


class TallyImportIn(BaseModel):
    xml: str = Field(min_length=1, max_length=40_000_000)
    commit: bool = False
    # Account type for a ledger whose Tally group does not say, by ledger name.
    types: dict[str, str] = Field(default_factory=dict)


def _t(el: ET.Element | None, tag: str) -> str:
    x = el.find(tag) if el is not None else None
    return (x.text or "").strip() if x is not None and x.text else ""


def _amt(v: str) -> Decimal:
    try:
        return Decimal((v or "0").replace(",", "").split()[0])
    except Exception:  # noqa: BLE001 - an amount Tally wrote with a unit or a rate
        m = re.search(r"-?[\d.]+", v or "")
        return Decimal(m.group(0)) if m else Decimal(0)


def _parse_tally(xml: str) -> dict:
    """Ledgers (with their group and opening balance) and vouchers from a Tally XML export."""
    head = xml[:4096].upper()
    if "<!DOCTYPE" in head or "<!ENTITY" in xml.upper():
        raise ValidationError("This file declares a DTD or entities; a Tally export does not. It was not read.")
    try:
        root = ET.fromstring(_BAD_CHARREF.sub("", xml))
    except ET.ParseError as e:
        raise ValidationError(f"This is not a readable Tally XML file ({e})") from None
    groups: dict[str, str] = {}
    for g in root.iter("GROUP"):
        name = (g.get("NAME") or _t(g, "NAME")).strip()
        if name:
            groups[name.lower()] = _t(g, "PARENT").lower()
    ledgers: dict[str, dict] = {}
    for l in root.iter("LEDGER"):
        name = (l.get("NAME") or _t(l, "NAME")).strip()
        if not name:
            continue
        ob = _amt(_t(l, "OPENINGBALANCE"))
        ledgers[name.lower()] = {"name": name, "group": _t(l, "PARENT"), "opening": ob}
    vouchers = []
    for v in root.iter("VOUCHER"):
        lines = []
        for tag in ("ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST"):
            for le in v.findall(tag):
                name = _t(le, "LEDGERNAME")
                amt = _amt(_t(le, "AMOUNT"))
                if name and amt:
                    # Tally writes a debit as a negative amount.
                    lines.append({"ledger": name, "debit": float(-amt) if amt < 0 else 0.0, "credit": float(amt) if amt > 0 else 0.0})
        raw_date = _t(v, "DATE")
        try:
            when = date_cls(int(raw_date[:4]), int(raw_date[4:6]), int(raw_date[6:8]))
        except (ValueError, IndexError):
            when = None
        vtype = (v.get("VCHTYPE") or _t(v, "VOUCHERTYPENAME")).strip()
        vouchers.append({
            "guid": _t(v, "GUID") or None, "number": _t(v, "VOUCHERNUMBER") or None, "date": when,
            "tally_type": vtype, "voucher_type": TALLY_VOUCHER.get(vtype.lower(), "journal"),
            "narration": _t(v, "NARRATION"), "lines": lines, "cancelled": _t(v, "ISCANCELLED").lower() == "yes",
        })
    return {"groups": groups, "ledgers": ledgers, "vouchers": vouchers}


def _tally_type(group: str, groups: dict[str, str]) -> tuple[str | None, bool]:
    """The account type and cash/bank flag for a Tally group, following custom groups up to a predefined one."""
    g, seen = (group or "").lower(), set()
    while g and g not in TALLY_GROUP_TYPE and g in groups and g not in seen:
        seen.add(g)
        g = groups[g]
    return TALLY_GROUP_TYPE.get(g), g in TALLY_CASH_GROUPS


@router.post("/import/tally")
async def import_tally(
    body: TallyImportIn,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Read a Tally XML export (masters and / or vouchers). Without ``commit`` it only
    reports what would happen; with it, missing ledgers become accounts and vouchers
    become entries. A voucher already imported (same Tally GUID, or number and date) is
    skipped, so the same file can be imported twice safely."""
    sid = active_school_id(principal)
    await _lock(db, sid)
    await _ensure_chart(db, sid)
    data = _parse_tally(body.xml)
    existing = {r.name.lower(): r for r in await _accounts(db)}
    names = set(data["ledgers"]) | {ln["ledger"].lower() for v in data["vouchers"] for ln in v["lines"]}
    plan_accounts, needs_type = [], []
    for key in sorted(names):
        if key in existing:
            continue
        info = data["ledgers"].get(key, {"name": next(ln["ledger"] for v in data["vouchers"] for ln in v["lines"] if ln["ledger"].lower() == key), "group": "", "opening": Decimal(0)})
        typ, cash = _tally_type(info["group"], data["groups"])
        chosen = body.types.get(info["name"]) or typ
        row = {"name": info["name"], "tally_group": info["group"] or None, "acc_type": chosen, "guessed": typ is not None,
               "is_cash_bank": cash, "opening": float(info["opening"])}
        plan_accounts.append(row)
        if chosen not in ACC_TYPES:
            needs_type.append(info["name"])
    have_src = {r[0] for r in (await db.execute(text("SELECT source_id FROM journal_entries WHERE source_type = 'tally'"))).all()}
    ok, skipped, problems = [], 0, []
    for v in data["vouchers"]:
        label = f"{v['tally_type'] or 'Voucher'} {v['number'] or ''} of {v['date'] or 'no date'}".strip()
        src = v["guid"] or f"{v['tally_type']}|{v['number']}|{v['date']}"
        if v["cancelled"]:
            continue
        if src in have_src:
            skipped += 1
            continue
        if not v["date"]:
            problems.append(f"{label}: no date")
            continue
        dr = round(sum(x["debit"] for x in v["lines"]), 2)
        cr = round(sum(x["credit"] for x in v["lines"]), 2)
        if len(v["lines"]) < 2 or dr != cr or dr <= 0:
            problems.append(f"{label}: debits {dr} and credits {cr} do not balance")
            continue
        ok.append({**v, "source_id": src[:80], "amount": dr})
    summary = {
        "accounts_to_create": plan_accounts, "needs_type": needs_type,
        "vouchers_found": len(data["vouchers"]), "vouchers_to_import": len(ok), "already_imported": skipped,
        "problems": problems[:200], "problem_count": len(problems),
        "from": _iso(min((v["date"] for v in ok), default=None)), "to": _iso(max((v["date"] for v in ok), default=None)),
        "total": round(sum(v["amount"] for v in ok), 2), "committed": False,
        "by_type": {t: sum(1 for v in ok if v["voucher_type"] == t) for t in VOUCHERS},
    }
    if not body.commit:
        return summary
    if needs_type:
        raise ValidationError(f"Choose a type for {len(needs_type)} account(s) first: {', '.join(needs_type[:5])}")
    ids = {k: a.id for k, a in existing.items()}
    used_codes = {a.code for a in existing.values()}
    base = {"asset": 1500, "liability": 2500, "equity": 3500, "income": 4500, "expense": 5500}
    for row in plan_accounts:
        n = base[row["acc_type"]]
        while str(n) in used_codes:
            n += 1
        used_codes.add(str(n))
        ob = row["opening"]  # Tally: negative = debit
        ids[row["name"].lower()] = (await db.execute(text(
            "INSERT INTO ledger_accounts (school_id, code, name, acc_type, group_name, is_cash_bank, opening_debit, opening_credit) "
            "VALUES (:s, :c, :n, :t, :g, :cb, :od, :oc) RETURNING id::text"
        ), {"s": sid, "c": str(n), "n": row["name"][:120], "t": row["acc_type"], "g": (row["tally_group"] or "Imported from Tally")[:60],
            "cb": row["is_cash_bank"] and row["acc_type"] == "asset", "od": max(-ob, 0), "oc": max(ob, 0)})).scalar_one()
    nxt = await _next_no(db)
    for v in sorted(ok, key=lambda x: (x["date"], x["number"] or "")):
        eid = (await db.execute(text(
            "INSERT INTO journal_entries (school_id, entry_no, entry_date, voucher_type, narration, reference, "
            "source_type, source_id, created_by) VALUES (:s, :no, :d, :t, :n, :r, 'tally', :sid, :by) RETURNING id::text"
        ), {"s": sid, "no": nxt, "d": v["date"], "t": v["voucher_type"], "n": (v["narration"] or f"{v['tally_type']} from Tally")[:2000],
            "r": (v["number"] or None) and v["number"][:80], "sid": v["source_id"], "by": principal.user_id})).scalar_one()
        nxt += 1
        await _insert_lines(db, sid, eid, [(ids[x["ledger"].lower()], x["debit"], x["credit"], None) for x in v["lines"]])
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="ledger.tally_import",
                       entity_type="journal_entry", summary=f"Imported {len(ok)} Tally vouchers and {len(plan_accounts)} accounts")
    return {**summary, "committed": True}


# Our account types, as the predefined Tally group an account goes under when its own group is not a Tally one.
TALLY_PARENT = {"asset": "Current Assets", "liability": "Current Liabilities", "equity": "Capital Account", "income": "Indirect Incomes", "expense": "Indirect Expenses"}
TALLY_VCHTYPE = {"receipt": "Receipt", "payment": "Payment", "journal": "Journal", "contra": "Contra"}


def _x(v: Any) -> str:
    """Text for a Tally XML element: escaped, and without the control characters Tally rejects."""
    from xml.sax.saxutils import escape
    return escape(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", " ", str(v or "")))


def _tally_parent(acc: Any) -> str:
    g = (acc.group_name or "").strip()
    if g.lower() in TALLY_GROUP_TYPE:
        # Already a Tally group (an account imported from Tally keeps its group): use Tally's own spelling.
        return g
    if acc.is_cash_bank:
        return "Cash-in-Hand" if "cash" in (acc.name or "").lower() else "Bank Accounts"
    return TALLY_PARENT.get(acc.acc_type, "Suspense A/c")


def _envelope(report: str, messages: list[str], company: str | None) -> str:
    sv = f"<STATICVARIABLES><SVCURRENTCOMPANY>{_x(company)}</SVCURRENTCOMPANY></STATICVARIABLES>" if company else ""
    body = "\n".join(f'<TALLYMESSAGE xmlns:UDF="TallyUDF">{m}</TALLYMESSAGE>' for m in messages)
    return ("<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>"
            f"<REQUESTDESC><REPORTNAME>{report}</REPORTNAME>{sv}</REQUESTDESC><REQUESTDATA>\n{body}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n")


@router.get("/export/tally")
async def export_tally(
    date_from: date_cls = Query(alias="from"),
    date_to: date_cls = Query(alias="to"),
    company: str | None = Query(default=None, max_length=120),
    include_tally: bool = False,
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The books as Tally XML, in two files to import into Tally (Gateway of Tally > Import Data): the masters
    (every account under its Tally group, with its opening balance) and the vouchers dated in the period.
    Entries that came from Tally are left out unless asked for, so nothing is posted twice."""
    if date_to < date_from:
        raise ValidationError("The period ends before it starts")
    sid = active_school_id(principal)
    await _sync(db, sid)
    accs = await _accounts(db)
    by_id = {a.id: a for a in accs}
    masters = []
    for a in accs:
        # Tally: a negative opening balance is a debit.
        ob = Decimal(a.opening_credit or 0) - Decimal(a.opening_debit or 0)
        masters.append(f'<LEDGER NAME="{_x(a.name)}" ACTION="Create"><NAME.LIST><NAME>{_x(a.name)}</NAME></NAME.LIST>'
                       f"<PARENT>{_x(_tally_parent(a))}</PARENT><OPENINGBALANCE>{ob:.2f}</OPENINGBALANCE></LEDGER>")
    rows = (await db.execute(text(
        "SELECT e.id::text AS id, e.entry_no, e.entry_date, e.voucher_type, e.narration, e.reference, e.source_type, "
        "l.account_id::text AS acc, l.debit, l.credit FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id "
        "WHERE e.entry_date BETWEEN :f AND :t AND (CAST(:inc AS boolean) OR COALESCE(e.source_type, '') <> 'tally') "
        "ORDER BY e.entry_date, e.entry_no, l.debit DESC"), {"f": date_from, "t": date_to, "inc": include_tally})).all()
    entries: dict[str, dict] = {}
    for r in rows:
        e = entries.setdefault(r.id, {"no": r.entry_no, "date": r.entry_date, "type": r.voucher_type, "narration": r.narration, "ref": r.reference, "lines": []})
        e["lines"].append((by_id[r.acc].name, Decimal(r.debit or 0), Decimal(r.credit or 0)))
    vouchers = []
    total = Decimal(0)
    for e in entries.values():
        vt = TALLY_VCHTYPE.get(e["type"], "Journal")
        lines = "".join(
            f"<ALLLEDGERENTRIES.LIST><LEDGERNAME>{_x(name)}</LEDGERNAME><ISDEEMEDPOSITIVE>{'Yes' if dr else 'No'}</ISDEEMEDPOSITIVE>"
            f"<AMOUNT>{(-dr if dr else cr):.2f}</AMOUNT></ALLLEDGERENTRIES.LIST>" for name, dr, cr in e["lines"])
        total += sum(dr for _, dr, _ in e["lines"])
        vouchers.append(f'<VOUCHER VCHTYPE="{vt}" ACTION="Create"><DATE>{e["date"]:%Y%m%d}</DATE><VOUCHERTYPENAME>{vt}</VOUCHERTYPENAME>'
                        f"<VOUCHERNUMBER>{e['no']}</VOUCHERNUMBER>" + (f"<REFERENCE>{_x(e['ref'])}</REFERENCE>" if e["ref"] else "")
                        + f"<NARRATION>{_x(e['narration'])}</NARRATION>{lines}</VOUCHER>")
    stamp = f"{date_from:%Y%m%d}-{date_to:%Y%m%d}"
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="ledger.tally_export", entity_type="journal_entry",
                       summary=f"Tally export: {len(masters)} ledgers, {len(vouchers)} vouchers from {date_from} to {date_to}")
    return {"from": date_from.isoformat(), "to": date_to.isoformat(), "ledgers": len(masters), "vouchers": len(vouchers), "total": float(total),
            "masters_file": f"tally-masters-{stamp}.xml", "masters_xml": _envelope("All Masters", masters, company),
            "vouchers_file": f"tally-vouchers-{stamp}.xml", "vouchers_xml": _envelope("Vouchers", vouchers, company)}


# --------------------------------------------------------------------------- owner dashboard

# Accounts whose spending counts as the cost of winning admissions, besides the
# system "Advertising & Admission Marketing" account.
_MARKETING = re.compile(r"advert|marketing|promotion|admission|hoarding|campaign|brochure", re.I)

# A student's class: the current enrollment, else the class of the student's section.
_STUDENT_CLASS = (
    "COALESCE((SELECT e.class_id FROM student_enrollments e WHERE e.student_id = st.id AND e.is_current LIMIT 1), "
    "(SELECT sec.class_id FROM sections sec WHERE sec.id = st.section_id))"
)


def overdue_as_of(period_end: date_cls) -> date_cls:
    """The day a bill must have been due before to count as overdue: today, or the
    period's end when that is earlier. The period's end alone counted every bill
    due later this month as overdue before its due date had come."""
    return min(period_end, school_now().date())


@router.get("/owner")
async def owner_dashboard(
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The owner's view over a period (default: this financial year to date): cash flow by
    month, how fast fees come in, each class's fees against its share of the costs, and
    what an admission costs against what it brings in."""
    await _sync(db, active_school_id(principal))
    t = date_to or date_cls.today()
    f = date_from or date_cls(t.year if t.month >= 4 else t.year - 1, 4, 1)
    if t < f:
        raise ValidationError("The end date is before the start date")

    # Cash flow: money into and out of cash and bank accounts, by month. A contra is
    # money moving between them and counts as neither.
    flow = (await db.execute(text(
        "SELECT to_char(e.entry_date, 'YYYY-MM') AS m, COALESCE(SUM(l.debit),0) AS i, COALESCE(SUM(l.credit),0) AS o "
        "FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN ledger_accounts a ON a.id = l.account_id "
        "WHERE a.is_cash_bank AND e.voucher_type <> 'contra' AND e.entry_date BETWEEN :f AND :t GROUP BY 1 ORDER BY 1"
    ), {"f": f, "t": t})).all()
    cash_ids = [a.id for a in await _accounts(db) if a.is_cash_bank]
    before = await _movements(db, upto=date_cls.fromordinal(f.toordinal() - 1))
    opening = 0.0
    for a in await _accounts(db):
        if a.is_cash_bank:
            dr, cr = before.get(a.id, (0.0, 0.0))
            opening += _f(a.opening_debit) - _f(a.opening_credit) + dr - cr
    months, running = [], round(opening, 2)
    for r in flow:
        running = round(running + _f(r.i) - _f(r.o), 2)
        months.append({"month": r.m, "money_in": _f(r.i), "money_out": _f(r.o), "net": round(_f(r.i) - _f(r.o), 2), "closing": running})
    total_in = round(sum(m["money_in"] for m in months), 2)
    total_out = round(sum(m["money_out"] for m in months), 2)

    # Collections: invoices raised in the period (not cancelled), what has been paid on them,
    # and, where the payment record exists, how long it took and whether it was on time.
    inv = (await db.execute(text(
        "SELECT COUNT(*) AS n, COALESCE(SUM(i.amount),0) AS billed, COALESCE(SUM(LEAST(i.amount_paid, i.amount)),0) AS paid, "
        "COALESCE(SUM(GREATEST(i.amount - i.amount_paid, 0)) FILTER (WHERE i.due_date < :asof),0) AS overdue "
        "FROM invoices i WHERE i.status <> 'cancelled' AND COALESCE(i.issued_on, i.created_at::date) BETWEEN :f AND :t"
    ), {"f": f, "t": t, "asof": overdue_as_of(t)})).one()
    timing = (await db.execute(text(
        "SELECT AVG(COALESCE(p.paid_on, p.created_at::date) - COALESCE(i.issued_on, i.created_at::date)) AS days, "
        "AVG(CASE WHEN i.due_date IS NULL THEN NULL WHEN COALESCE(p.paid_on, p.created_at::date) <= i.due_date THEN 1.0 ELSE 0.0 END) AS on_time, "
        "COUNT(*) AS n FROM payments p JOIN invoices i ON i.id = p.invoice_id "
        "WHERE p.status = 'success' AND COALESCE(p.paid_on, p.created_at::date) BETWEEN :f AND :t"
    ), {"f": f, "t": t})).one()
    billed, paid = _f(inv.billed), _f(inv.paid)
    collections = {
        "invoices": int(inv.n), "billed": billed, "collected": paid, "outstanding": round(billed - paid, 2),
        "overdue": _f(inv.overdue), "collection_rate": round(paid / billed * 100, 1) if billed else None,
        "payments_counted": int(timing.n),
        "avg_days_to_pay": round(float(timing.days), 1) if timing.days is not None else None,
        "paid_on_time_pct": round(float(timing.on_time) * 100, 1) if timing.on_time is not None else None,
    }

    # Expenditure in the period, from the ledger: what the margins share out.
    spend = await _movements(db, upto=t, since=f)
    accts = await _accounts(db)
    expenditure = round(sum(spend.get(a.id, (0.0, 0.0))[0] - spend.get(a.id, (0.0, 0.0))[1] for a in accts if a.acc_type == "expense"), 2)
    marketing = round(sum(
        spend.get(a.id, (0.0, 0.0))[0] - spend.get(a.id, (0.0, 0.0))[1]
        for a in accts if a.acc_type == "expense" and (a.system_key == "marketing" or _MARKETING.search(f"{a.name} {a.group_name}"))
    ), 2)

    # Class margin: fees billed and collected per class against its share of expenditure,
    # shared by headcount (each active student carries the same share).
    classes = (await db.execute(text(
        f"SELECT c.id::text AS id, c.name, c.level, COUNT(DISTINCT st.id) AS students FROM students st "
        f"JOIN classes c ON c.id = {_STUDENT_CLASS} WHERE st.status = 'active' GROUP BY c.id, c.name, c.level"
    ))).all()
    fees = {r.c: r for r in (await db.execute(text(
        f"SELECT COALESCE(i.class_id, (SELECT {_STUDENT_CLASS} FROM students st WHERE st.id = i.student_id))::text AS c, "
        "COALESCE(SUM(i.amount),0) AS billed, COALESCE(SUM(LEAST(i.amount_paid, i.amount)),0) AS paid FROM invoices i "
        "WHERE i.status <> 'cancelled' AND COALESCE(i.issued_on, i.created_at::date) BETWEEN :f AND :t GROUP BY 1"
    ), {"f": f, "t": t})).all()}
    headcount = sum(int(c.students) for c in classes)
    per_student_cost = round(expenditure / headcount, 2) if headcount else None
    class_rows = []
    for c in sorted(classes, key=lambda x: (x.level, x.name)):
        fr = fees.get(c.id)
        b, p = (_f(fr.billed), _f(fr.paid)) if fr else (0.0, 0.0)
        cost = round((per_student_cost or 0) * int(c.students), 2)
        class_rows.append({
            "class_id": c.id, "class_name": c.name, "students": int(c.students), "billed": b, "collected": p,
            "cost_share": cost, "margin": round(p - cost, 2), "fee_per_student": round(p / int(c.students), 2) if c.students else None,
        })

    # Admissions: enquiries made in the period, how many became applications and
    # students, what was spent winning them, and a year's fees as their value.
    adm = (await db.execute(text(
        "SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE stage <> 'enquiry' OR enrolled_student_id IS NOT NULL) AS converted, "
        "COUNT(*) FILTER (WHERE stage = 'enrolled' OR enrolled_student_id IS NOT NULL) AS enrolled "
        "FROM admission_applications WHERE created_at::date BETWEEN :f AND :t"
    ), {"f": f, "t": t})).one()
    year_billed = _f((await db.execute(text(
        "SELECT COALESCE(SUM(amount),0) FROM invoices WHERE status <> 'cancelled' "
        "AND COALESCE(issued_on, created_at::date) > :y AND COALESCE(issued_on, created_at::date) <= :t"
    ), {"t": t, "y": date_cls.fromordinal(t.toordinal() - 365)})).scalar_one())
    value = round(year_billed / headcount, 2) if headcount else None
    enrolled = int(adm.enrolled)
    cost_per_adm = round(marketing / enrolled, 2) if enrolled and marketing else None
    admissions = {
        "enquiries": int(adm.n), "converted": int(adm.converted), "enrolled": enrolled,
        "conversion_rate": round(enrolled / int(adm.n) * 100, 1) if adm.n else None,
        "marketing_spend": marketing, "cost_per_enquiry": round(marketing / int(adm.n), 2) if adm.n and marketing else None,
        "cost_per_admission": cost_per_adm, "value_per_admission": value,
        "value_to_cost": round(value / cost_per_adm, 1) if value and cost_per_adm else None,
    }
    return {
        "from": _iso(f), "to": _iso(t),
        "cash_flow": {"opening": round(opening, 2), "money_in": total_in, "money_out": total_out,
                      "closing": round(opening + total_in - total_out, 2), "months": months, "accounts": len(cash_ids)},
        "collections": collections,
        "expenditure": expenditure, "per_student_cost": per_student_cost, "active_students": headcount,
        "classes": class_rows, "admissions": admissions,
    }


@router.get("/owner/class/{class_id}")
async def owner_class_students(
    class_id: str,
    date_from: date_cls | None = Query(default=None, alias="from"),
    date_to: date_cls | None = Query(default=None, alias="to"),
    principal: Principal = Depends(_books),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Each active student of a class: fees billed and paid in the period against the
    average cost of a student, so the per-student margin."""
    await _sync(db, active_school_id(principal))
    t = date_to or date_cls.today()
    f = date_from or date_cls(t.year if t.month >= 4 else t.year - 1, 4, 1)
    accts = await _accounts(db)
    spend = await _movements(db, upto=t, since=f)
    expenditure = sum(spend.get(a.id, (0.0, 0.0))[0] - spend.get(a.id, (0.0, 0.0))[1] for a in accts if a.acc_type == "expense")
    # The same headcount the dashboard shares costs over: active students with a class.
    headcount = int((await db.execute(text(
        f"SELECT COUNT(*) FROM students st WHERE st.status = 'active' AND {_STUDENT_CLASS} IS NOT NULL"
    ))).scalar_one())
    per = round(expenditure / headcount, 2) if headcount else 0.0
    rows = (await db.execute(text(
        f"SELECT st.id::text AS id, st.first_name, st.last_name, st.admission_no, "
        "COALESCE(SUM(i.amount) FILTER (WHERE i.status <> 'cancelled'),0) AS billed, "
        "COALESCE(SUM(LEAST(i.amount_paid, i.amount)) FILTER (WHERE i.status <> 'cancelled'),0) AS paid "
        "FROM students st LEFT JOIN invoices i ON i.student_id = st.id AND COALESCE(i.issued_on, i.created_at::date) BETWEEN :f AND :t "
        f"WHERE st.status = 'active' AND {_STUDENT_CLASS} = CAST(:c AS uuid) "
        "GROUP BY st.id, st.first_name, st.last_name, st.admission_no ORDER BY st.first_name, st.last_name"
    ), {"f": f, "t": t, "c": class_id})).all()
    return {
        "from": _iso(f), "to": _iso(t), "cost_per_student": per,
        "students": [{
            "id": r.id, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no,
            "billed": _f(r.billed), "paid": _f(r.paid), "outstanding": round(_f(r.billed) - _f(r.paid), 2),
            "margin": round(_f(r.paid) - per, 2),
        } for r in rows],
    }
