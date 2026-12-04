"""What the payroll office needs around a payroll run: each employee's statutory and
bank details, the days not paid for before the run, the salary register after it,
and the files that go out of the school: the bank's salary upload, the PF return
(EPFO ECR) and the ESI monthly contribution file.

Details live on the employee (``profile.payroll.statutory`` and ``.bank``) beside the
salary components Assign Salary Structure writes there; this only merges into them.
The files are built from the payslips of the month, so they always agree with what
was generated, and each comes with the warnings that would make a bank or portal
reject it (no account number, no UAN).
"""

from __future__ import annotations

import csv
import io
import re
from datetime import date as date_cls

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.routes.hr import _lop_days, _month_bounds
from app.models import Payslip, Staff

router = APIRouter(prefix="/api/erp/hr/payroll", tags=["payroll-files"])

_view = require(Permission.HR_READ)
_edit = require(Permission.STAFF_WRITE)

MONTH = r"^\d{4}-\d{2}$"
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


class Statutory(BaseModel):
    pf: bool | None = None
    esi: bool | None = None
    pt: bool | None = None
    tds: bool | None = None
    regime: str | None = Field(default=None, pattern=r"^(new|old)?$")
    declared_80c: float | None = Field(default=None, ge=0, le=10000000)
    declared_other: float | None = Field(default=None, ge=0, le=100000000)
    uan: str | None = None
    esic_no: str | None = None
    pan: str | None = None


# Every statutory field a save can change: changing any of them makes the save
# a statutory edit, which must leave a PAN on file (sheet round 10, BUG-21).
STATUTORY_FIELDS: tuple[tuple[str, str], ...] = tuple(("statutory", k) for k in Statutory.model_fields)


class Bank(BaseModel):
    holder: str | None = Field(default=None, max_length=120)
    account_no: str | None = None
    ifsc: str | None = None
    bank_name: str | None = Field(default=None, max_length=120)
    # How the salary is paid (Principal BUG-34, round 7): "bank" (bank transfer),
    # "cash" or "cheque". Kept in the same JSON as the account (profile.payroll.bank),
    # so no migration; an employee saved before it has none and reads as "bank".
    pay_mode: str | None = None


PAY_MODES = ("bank", "cash", "cheque")


def pay_mode(bank: dict) -> str:
    """How this employee's salary is paid; one saved before the field existed is a bank transfer."""
    return str((bank or {}).get("pay_mode") or "bank").strip().lower() or "bank"


# Each number's shape, checked in words rather than with `pattern`, whose
# refusal read "String should match pattern '^([A-Za-z]{5}...'" to the payroll
# office. Checked when the save changes that number, so an employee whose old
# UAN predates the rule can still have their bank details corrected.
FORMATS: dict[tuple[str, str], tuple[str, str]] = {
    ("statutory", "uan"): (r"[0-9]{12}", "A UAN is 12 digits."),
    ("statutory", "esic_no"): (r"[0-9]{10,17}", "An ESIC IP number is 10 to 17 digits."),
    ("statutory", "pan"): (r"[A-Za-z]{5}[0-9]{4}[A-Za-z]", "A PAN is 5 letters, 4 digits and a letter, like ABCDE1234F."),
    ("bank", "account_no"): (r"[0-9]{6,20}", "An account number is 6 to 20 digits."),
    ("bank", "ifsc"): (r"[A-Za-z]{4}0[A-Za-z0-9]{6}", "An IFSC is 11 characters: 4 letters, a 0, then 6 letters or digits."),
}


class DetailsIn(BaseModel):
    statutory: Statutory | None = None
    bank: Bank | None = None


def _name(s: Staff) -> str:
    return f"{s.first_name} {s.last_name or ''}".strip()


def _details(s: Staff) -> dict:
    payroll = (s.profile or {}).get("payroll") or {}
    comp = payroll.get("components") if isinstance(payroll.get("components"), dict) else {}
    return {
        "staff_id": str(s.id), "employee_no": s.employee_no, "name": _name(s), "designation": s.designation,
        "statutory": payroll.get("statutory") or {}, "bank": payroll.get("bank") or {},
        "basic": comp.get("basic") or payroll.get("basicSalary"), "has_structure": bool(comp),
    }


@router.get("/details")
async def list_details(
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    rows = (await db.execute(select(Staff).where(Staff.status == "active").order_by(Staff.first_name))).scalars()
    return [_details(s) for s in rows]


# The audit trail's names for the bank and statutory details.
_DETAIL_LABELS: dict[tuple[str, str], str] = {
    ("bank", "holder"): "account holder", ("bank", "account_no"): "account number",
    ("bank", "ifsc"): "IFSC", ("bank", "bank_name"): "bank", ("bank", "pay_mode"): "paid by",
    ("statutory", "pf"): "PF", ("statutory", "esi"): "ESI", ("statutory", "pt"): "PT",
    ("statutory", "tds"): "TDS", ("statutory", "regime"): "tax regime",
    ("statutory", "declared_80c"): "80C declared", ("statutory", "declared_other"): "other declared",
    ("statutory", "uan"): "UAN", ("statutory", "esic_no"): "ESIC IP number", ("statutory", "pan"): "PAN",
}


def _masked(v) -> str:
    """A value as the audit trail shows it: its last four characters only."""
    if v is None or v == "":
        return "blank"
    if isinstance(v, bool):
        return "yes" if v else "no"
    shown = str(v).strip()
    return shown if len(shown) <= 4 else "••••" + shown[-4:]


def _part(payroll, part: str) -> dict:
    found = payroll.get(part) if isinstance(payroll, dict) else None
    return found if isinstance(found, dict) else {}


def detail_changes(before, after) -> list[str]:
    """What changed in the bank and statutory details between two
    ``profile.payroll`` objects, one masked "old → new" line per field."""
    out: list[str] = []
    for part in ("bank", "statutory"):
        old, new = _part(before, part), _part(after, part)
        for k in sorted(set(old) | set(new)):
            o, n = old.get(k), new.get(k)
            if part == "bank" and k == "pay_mode":
                o, n = pay_mode(old), pay_mode(new)
            if o == n or (o in (None, "") and n in (None, "")):
                continue
            out.append(f"{_DETAIL_LABELS.get((part, k), f'{part} {k}')} {_masked(o)} → {_masked(n)}")
    return out


async def audit_detail_changes(db: AsyncSession, principal: Principal, s: Staff, before, after) -> None:
    """Record who changed an employee's bank or statutory details, and from what.

    Salary is paid to the account on file and filed under the PAN and UAN on
    file, so changing them quietly is how a salary is diverted; neither this
    screen nor the staff edit left any trace. Values are masked to their last
    four characters: the audit trail is read by more people than these details.
    Nothing is written when nothing changed.
    """
    changes = detail_changes(before, after)
    if not changes:
        return
    await record_audit(
        db, school_id=active_school_id(principal), actor_user_id=principal.user_id,
        action="staff.payroll_details", entity_type="staff", entity_id=s.id,
        summary=f"Bank / statutory details of {_name(s)} ({s.employee_no}) changed: " + "; ".join(changes),
    )


@router.patch("/details/{staff_id}")
async def save_details(
    staff_id: str,
    body: DetailsIn,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    s = (await db.execute(select(Staff).where(Staff.id == staff_id))).scalar_one_or_none()
    if s is None:
        raise NotFoundError("Employee not found")
    profile = dict(s.profile or {})
    before = dict(profile.get("payroll") or {})
    payroll = dict(before)
    changed: set[tuple[str, str]] = set()
    for key, part in (("statutory", body.statutory), ("bank", body.bank)):
        if part is None:
            continue
        old = dict(before.get(key) or {})
        cur = dict(old)
        for k, v in part.model_dump(exclude_unset=True).items():
            if isinstance(v, str):
                v = v.strip().upper() if k in ("ifsc", "pan") else v.strip()
                v = v or None
            if key == "bank" and k == "pay_mode":
                v = (v or "bank").lower()
                if v not in PAY_MODES:
                    raise ValidationError("Salary is paid by bank transfer, cash or cheque.")
                # No mode saved yet reads as a bank transfer, so sending "bank" for it changes nothing.
                if v != pay_mode(old):
                    changed.add((key, k))
                cur[k] = v
                continue
            cur[k] = v
            if v != old.get(k) and not (v in (None, "") and old.get(k) in (None, "")):
                changed.add((key, k))
        payroll[key] = cur
    check_formats(payroll, changed)
    check_bank_required(payroll, changed)
    await _check_details(db, s, payroll, changed=changed)
    profile["payroll"] = payroll
    s.profile = profile
    await db.flush()
    await audit_detail_changes(db, principal, s, before, payroll)
    return _details(s)


def check_formats(payroll: dict, changed: set[tuple[str, str]] | None = None) -> None:
    """Each number the save changes has its shape (FORMATS)."""
    for (key, k), (pattern, message) in FORMATS.items():
        v = (payroll.get(key) or {}).get(k)
        if (changed is None or (key, k) in changed) and v and not re.fullmatch(pattern, str(v).strip()):
            raise ValidationError(message)


BANK_REQUIRED: tuple[tuple[str, str], ...] = (
    ("holder", "the account holder's name"),
    ("account_no", "the account number"),
    ("ifsc", "the IFSC"),
)


def check_bank_required(payroll: dict, changed: set[tuple[str, str]] | None = None) -> None:
    """A salary paid by bank transfer needs the account it goes to (Principal BUG-34, round 7).

    The owner's rule: account holder, account number and IFSC are required while
    the employee's salary is paid by bank transfer (the default, and what an
    employee saved before the mode existed reads as), and optional for cash or
    cheque. Like the other rules here it is applied when the save changes the
    mode or one of those fields, so a cash-paid employee's PAN, or an old record's
    UAN, can still be corrected; the form holds it on every save.
    """
    bank = payroll.get("bank") or {}
    fields = {("bank", "pay_mode"), *(("bank", k) for k, _ in BANK_REQUIRED)}
    if changed is not None and not changed.intersection(fields):
        return
    if pay_mode(bank) != "bank":
        return
    for k, what in BANK_REQUIRED:
        if not str(bank.get(k) or "").strip():
            raise ValidationError(f"Salary is paid by bank transfer, so enter {what} (or choose Cash or Cheque).")


def applies(st: dict, key: str) -> bool:
    """Whether PF / ESI / TDS applies to this employee, as the form shows its tick.

    It applies unless it is ticked off for the employee (``False``), which is
    what the payroll run deducts by (hr._slip_input: each applies unless
    switched off for this employee) once the school switches the scheme on in
    Payroll Rules. So a new employee's PF, ESI and TDS show ticked, and the UAN
    and ESIC IP number they are filed under are required, starred on the form as
    it opens, until the principal unticks the scheme for them (Principal BUG-32,
    BUG-35, round 6: round 2 followed the school's switch, which is off by
    default, so the form opened with no star at all). The PAN no longer follows
    the TDS tick: it is required of every employee (sheet round 10, BUG-21).
    """
    return st.get(key) is not False


async def _check_details(db: AsyncSession, s: Staff, payroll: dict, *, changed: set[tuple[str, str]] | None = None) -> None:
    """The rules the PF and ESI returns and the bank's salary file depend on.

    PF and ESI apply unless switched off for the employee, so with either on the
    member number it is filed under is required: an ECR line without a UAN, or an
    ESI line without an IP number, is rejected by the portal. A PAN is required of
    every employee (sheet round 10, BUG-21). And one bank account
    or PAN belongs to one person: a second employee with the same account number
    (at the same IFSC) would have their salary paid to the first, and a PAN is
    unique to its holder.

    ``changed`` (the (part, field) pairs a save changes): each rule is applied
    only when the save changes a field it reads, so correcting an IFSC is not
    refused for a UAN the employee lacked before PF was switched on.
    """

    def on(*fields: tuple[str, str]) -> bool:
        return changed is None or bool(changed.intersection(fields))

    st = payroll.get("statutory") or {}
    bank = payroll.get("bank") or {}
    # PF or ESI applying to the employee (ticked, or never unticked) makes its
    # member number required even while the school has not switched it on yet:
    # the tick says they are covered.
    if on(("statutory", "pf"), ("statutory", "uan")) and applies(st, "pf") and not st.get("uan"):
        raise ValidationError("PF applies to this employee, so enter their 12-digit UAN (or untick PF).")
    if on(("statutory", "esi"), ("statutory", "esic_no")) and applies(st, "esi") and not st.get("esic_no"):
        raise ValidationError("ESI applies to this employee, so enter their ESIC IP number (or untick ESI).")
    # PAN is required for every employee (sheet round 10, BUG-21: "UAN and PAN
    # mandatory"), not only while TDS applies as rounds 2-9 had it: payroll,
    # Form 16 and the 24Q return name each employee by it. UAN stays tied to PF
    # above, since an employee outside PF has no UAN to give.
    # When it is judged, like the Aadhaar rule (aadhaar_rule.py) judging only the
    # values an edit changes: a save that changes any statutory detail (the PAN
    # itself, clearing it included, a tick, the regime...) must leave a PAN on
    # file. A save that touches only the bank account is not refused for a PAN
    # missing from a record saved before this rule, so that record can still
    # have its salary account corrected; the form itself holds the star on
    # every save, as it does for the UAN.
    if on(*STATUTORY_FIELDS) and not str(st.get("pan") or "").strip():
        raise ValidationError("Enter the employee's PAN: it is required for every employee (5 letters, 4 digits and a letter, like ABCDE1234F).")
    pan = (st.get("pan") or "").upper() if on(("statutory", "pan")) else ""
    bank_moved = on(("bank", "account_no"), ("bank", "ifsc"))
    acct, ifsc = (bank.get("account_no") if bank_moved else None), (bank.get("ifsc") or "").upper()
    if bank_moved and bool(bank.get("account_no")) != bool(ifsc):
        raise ValidationError("Enter both the account number and its IFSC.")
    if not pan and not acct:
        return
    others = (await db.execute(select(Staff).where(Staff.id != s.id))).scalars()
    for o in others:
        op = ((o.profile or {}).get("payroll") or {})
        ost, obank = op.get("statutory") or {}, op.get("bank") or {}
        if pan and (ost.get("pan") or "").upper() == pan:
            raise ValidationError(f"PAN {pan} is already recorded for {_name(o)}. A PAN belongs to one person.")
        # One account number is one person's salary account, whichever IFSC it
        # was typed with (round 2 of BUG-34): the same number under another
        # branch's IFSC is the same account mistyped, or a second employee's
        # salary paid into the first's. The same IFSC with a different account
        # number is a colleague at the same branch, and is fine.
        if acct and str(obank.get("account_no") or "").strip() == str(acct).strip():
            other_ifsc = (obank.get("ifsc") or "").upper()
            where = f" at {other_ifsc}" if other_ifsc else ""
            raise ValidationError(f"Account {acct} is already {_name(o)}'s salary account{where}. One account takes one employee's salary.")


@router.get("/lop")
async def lop_preview(
    month: str = Query(..., pattern=MONTH),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Before a run: each employee's absences, approved leave and unpaid days for the month."""
    staff = list((await db.execute(select(Staff).where(Staff.status == "active").order_by(Staff.first_name))).scalars())
    lop = await _lop_days(db, [s.id for s in staff], month)
    start, end = _month_bounds(month)
    return [{"staff_id": str(s.id), "employee_no": s.employee_no, "name": _name(s), "days": (end - start).days + 1,
             **lop.get(str(s.id), {})} for s in staff]


async def _month_slips(db: AsyncSession, month: str) -> list[tuple[Payslip, Staff]]:
    rows = (await db.execute(
        select(Payslip, Staff).join(Staff, Staff.id == Payslip.staff_id).where(Payslip.month == month).order_by(Staff.first_name)
    )).all()
    if not rows:
        raise NotFoundError(f"No salary generated for {month} yet")
    return [(p, s) for p, s in rows]


def _f(v) -> float:
    return round(float(v or 0), 2)


@router.get("/register")
async def register(
    month: str = Query(..., pattern=MONTH),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The month's salary register: every payslip with its lines and the employer's share."""
    rows = await _month_slips(db, month)
    items, heads = [], {}
    for p, s in rows:
        for ln in p.lines or []:
            heads.setdefault(ln["code"], {"code": ln["code"], "label": ln["label"], "kind": ln["kind"]})
        items.append({
            "payslip_id": str(p.id), "staff_id": str(s.id), "employee_no": s.employee_no, "name": _name(s), "designation": s.designation,
            "status": p.status, "basic": _f(p.basic), "allowances": _f(p.allowances), "gross": _f(p.gross if p.gross is not None else (_f(p.basic) + _f(p.allowances))),
            "deductions": _f(p.deductions), "net": _f(p.net), "lines": p.lines or [], "employer": p.employer or {},
            "working_days": p.working_days, "paid_days": _f(p.paid_days) if p.paid_days is not None else None, "lop_days": _f(p.lop_days), "arrears": _f(p.arrears),
            "bank": ((s.profile or {}).get("payroll") or {}).get("bank") or {},
        })
    total = lambda k: round(sum(x[k] for x in items), 2)  # noqa: E731
    er = lambda k: round(sum(float((x["employer"] or {}).get(k) or 0) for x in items), 2)  # noqa: E731
    by_code = {}
    for x in items:
        for ln in x["lines"]:
            by_code[ln["code"]] = round(by_code.get(ln["code"], 0) + float(ln["amount"]), 2)
    return {
        "month": month, "items": items, "heads": list(heads.values()),
        "totals": {"gross": total("gross"), "deductions": total("deductions"), "net": total("net"), "by_head": by_code,
                   "employer_pf": er("pf_total"), "employer_eps": er("eps"), "employer_esi": er("esi")},
    }


def _csv(rows: list[list]) -> str:
    buf = io.StringIO()
    csv.writer(buf, lineterminator="\r\n").writerows(rows)
    return buf.getvalue()


@router.get("/files/{kind}")
async def payroll_file(
    kind: str,
    month: str = Query(..., pattern=MONTH),
    only_pending: bool = False,
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """A file for the month, as text with its name, and what is missing from it.

    bank: the bank's bulk salary upload (beneficiary, account, IFSC, amount, narration)
    pf_ecr: EPFO's ECR v2 text return, one line per member with a UAN
    esi: ESIC's monthly contribution sheet, one row per employee with an IP number
    """
    if kind not in ("bank", "pf_ecr", "esi"):
        raise ValidationError("Unknown file")
    rows = await _month_slips(db, month)
    label = f"{MONTHS[int(month[5:7]) - 1]} {month[:4]}"
    warnings: list[str] = []
    if kind == "bank":
        out = [["Beneficiary Name", "Account Number", "IFSC", "Amount", "Narration", "Employee No"]]
        total = 0.0
        for p, s in rows:
            if only_pending and p.status == "paid":
                continue
            if _f(p.net) <= 0:
                continue
            bank = ((s.profile or {}).get("payroll") or {}).get("bank") or {}
            if pay_mode(bank) != "bank":
                warnings.append(f"{_name(s)} ({s.employee_no}): paid by {pay_mode(bank)}, left out")
                continue
            if not bank.get("account_no") or not bank.get("ifsc"):
                warnings.append(f"{_name(s)} ({s.employee_no}): no bank account or IFSC, left out")
                continue
            out.append([(bank.get("holder") or _name(s))[:35], bank["account_no"], bank["ifsc"], f"{_f(p.net):.2f}", f"Salary {label}", s.employee_no])
            total += _f(p.net)
        return {"filename": f"salary-bank-{month}.csv", "content": _csv(out), "count": len(out) - 1, "total": round(total, 2), "warnings": warnings}
    if kind == "pf_ecr":
        lines, count = [], 0
        for p, s in rows:
            er = p.employer or {}
            if not er.get("pf_total") and not any(ln.get("code") == "pf" for ln in p.lines or []):
                continue
            st = ((s.profile or {}).get("payroll") or {}).get("statutory") or {}
            if not st.get("uan"):
                warnings.append(f"{_name(s)} ({s.employee_no}): PF deducted but no UAN, left out")
                continue
            ee = next((int(ln["amount"]) for ln in p.lines or [] if ln.get("code") == "pf"), 0)
            gross = int(round(_f(p.gross)))
            epf_w, eps_w, edli_w = int(er.get("pf_base") or 0), int(er.get("edli_wage") or 0), int(er.get("edli_wage") or 0)
            name = re.sub(r"[^A-Za-z .]", "", _name(s)).upper()
            lines.append("#~#".join(str(x) for x in (st["uan"], name, gross, epf_w, eps_w, edli_w, ee, int(er.get("eps") or 0),
                                                       int(er.get("epf") or 0), int(round(_f(p.lop_days))), 0)))
            count += 1
        return {"filename": f"pf-ecr-{month}.txt", "content": "\n".join(lines), "count": count, "warnings": warnings}
    # esi
    out = [["IP Number", "IP Name", "No of Days for which wages paid/payable during the month", "Total Monthly Wages", "Reason Code for Zero workings days", "Last Working Day"]]
    for p, s in rows:
        er = p.employer or {}
        if "esi" not in er:
            continue
        st = ((s.profile or {}).get("payroll") or {}).get("statutory") or {}
        if not st.get("esic_no"):
            warnings.append(f"{_name(s)} ({s.employee_no}): ESI deducted but no IP number, left out")
            continue
        days = int(round(_f(p.paid_days))) if p.paid_days is not None else 0
        out.append([st["esic_no"], _name(s), days, int(round(_f(er.get("esi_wage")))), "" if days else "0", ""])
    return {"filename": f"esi-contribution-{month}.csv", "content": _csv(out), "count": len(out) - 1, "warnings": warnings}
