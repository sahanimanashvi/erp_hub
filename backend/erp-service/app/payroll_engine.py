"""The salary for one employee for one month, under the school's payroll rules.

Pure arithmetic, no database: the payroll run gathers the inputs (the employee's
salary components, their statutory details, the days they were not paid for, any
arrears) and this turns them into payslip lines.

What it applies, each only when the school has switched it on (Setup > Payroll
Rules) and, where it says so, when it applies to the employee:

* Loss of pay: every earning is paid for the days worked, out of the month's days
  (calendar days, or a fixed 30).
* Provident Fund: employee and employer at 12 % of PF wages (basic + DA), on wages
  up to the ceiling (Rs 15,000) unless the school pays on full wages; the
  employer's share split into pension (EPS, 8.33 % up to the ceiling) and EPF.
* ESI: when the month's gross is within the limit (Rs 21,000), 0.75 % from the
  employee and 3.25 % from the employer, each rounded up to the next rupee.
* Professional tax: the state's monthly slab on gross, with February's own amount
  where the state has one.
* Income tax (TDS): the year's tax projected from this month's full salary under
  the employee's regime, divided by twelve. New regime (FY 2025-26 on): standard
  deduction 75,000, slabs to 30 % above 24 lakh, nothing payable up to 12 lakh
  taxable (87A, with marginal relief). Old regime: standard deduction 50,000,
  the employee's declared deductions (80C capped at 1.5 lakh together with their
  PF, and the rest as declared), and
  nothing payable up to 5 lakh. Health and education cess 4 %.

Amounts are whole rupees, as payslips and the statutory returns use them.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field

DEFAULT_RULES: dict = {
    "days_basis": "calendar",  # calendar | fixed30
    "lop": {"enabled": False},
    "pf": {"enabled": False, "employee_rate": 12.0, "employer_rate": 12.0, "eps_rate": 8.33, "ceiling": 15000, "cap_at_ceiling": True},
    "esi": {"enabled": False, "employee_rate": 0.75, "employer_rate": 3.25, "gross_limit": 21000},
    # No state and no slabs until the school sets them: PT is the state's, not ours.
    "pt": {"enabled": False, "state": "", "slabs": [], "february_amount": None},
    "tds": {"enabled": False, "default_regime": "new"},
}

NEW_SLABS = [(400000, 0.0), (800000, 0.05), (1200000, 0.10), (1600000, 0.15), (2000000, 0.20), (2400000, 0.25), (math.inf, 0.30)]
OLD_SLABS = [(250000, 0.0), (500000, 0.05), (1000000, 0.20), (math.inf, 0.30)]


def merged_rules(saved: dict | None) -> dict:
    """The school's rules over the defaults, section by section."""
    out = {k: (dict(v) if isinstance(v, dict) else v) for k, v in DEFAULT_RULES.items()}
    for k, v in (saved or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = {**out[k], **v}
        elif k in out:
            out[k] = v
    return out


def statutory_on(rules: dict) -> bool:
    """Whether the school uses any of it; if not, the payroll run keeps its old arithmetic."""
    return any((rules.get(k) or {}).get("enabled") for k in ("lop", "pf", "esi", "pt", "tds"))


def _slab_tax(income: float, slabs: list[tuple[float, float]]) -> float:
    tax, lower = 0.0, 0.0
    for upper, rate in slabs:
        if income > lower:
            tax += (min(income, upper) - lower) * rate
        lower = upper
    return tax


def annual_tax(taxable: float, regime: str) -> float:
    """Income tax for a year's taxable income, after the 87A rebate and with cess."""
    taxable = max(0.0, taxable)
    if regime == "old":
        tax = _slab_tax(taxable, OLD_SLABS)
        if taxable <= 500000:
            tax = 0.0
    else:
        tax = _slab_tax(taxable, NEW_SLABS)
        if taxable <= 1200000:
            tax = 0.0
        else:
            # Marginal relief: the tax may not exceed what the income is above 12 lakh.
            tax = min(tax, taxable - 1200000)
    return round(tax * 1.04)


def pt_amount(gross: float, pt: dict, month: int) -> int:
    for s in pt.get("slabs") or []:
        lo = float(s.get("from") or 0)
        hi = s.get("to")
        if gross >= lo and (hi in (None, "") or gross <= float(hi)):
            amt = float(s.get("amount") or 0)
            if month == 2 and pt.get("february_amount") not in (None, "") and amt > 0:
                return int(round(float(pt["february_amount"])))
            return int(round(amt))
    return 0


@dataclass
class SlipInput:
    basic: float
    hra: float = 0.0
    da: float = 0.0
    other: float = 0.0
    other_deductions: float = 0.0
    days_in_month: int = 30
    lop_days: float = 0.0
    month: int = 1
    arrears: float = 0.0          # extra gross owed for earlier months
    arrears_pf_wage: float = 0.0  # the part of the arrears that is basic + DA
    pf_applicable: bool = True
    esi_applicable: bool = True
    pt_applicable: bool = True
    tds_applicable: bool = True
    regime: str = "new"
    declared_80c: float = 0.0     # old regime: 80C investments other than PF (capped with PF at 1.5 lakh)
    declared_other: float = 0.0   # old regime: everything else declared (80D, HRA exemption, home loan interest...)
    earning_labels: dict = field(default_factory=dict)


def compute(inp: SlipInput, rules: dict) -> dict:
    """Payslip lines, totals and the employer's contributions for one month."""
    days = 30 if rules.get("days_basis") == "fixed30" else max(1, inp.days_in_month)
    lop = min(float(inp.lop_days or 0), days) if (rules.get("lop") or {}).get("enabled") else 0.0
    paid_days = days - lop
    factor = paid_days / days
    full = {"basic": inp.basic, "da": inp.da, "hra": inp.hra, "other": inp.other}
    labels = {"basic": "Basic", "da": "Dearness Allowance", "hra": "House Rent Allowance", "other": "Other Allowances", **inp.earning_labels}
    earned = {k: round(v * factor) for k, v in full.items()}
    lines: list[dict] = [{"code": k, "label": labels[k], "kind": "earning", "amount": earned[k]} for k in ("basic", "da", "hra", "other") if earned[k]]
    if inp.arrears:
        lines.append({"code": "arrears", "label": "Arrears", "kind": "earning", "amount": round(inp.arrears)})
    gross = sum(x["amount"] for x in lines)
    full_gross = sum(full.values())
    employer: dict = {}

    pf = rules.get("pf") or {}
    ee_pf = 0
    if pf.get("enabled") and inp.pf_applicable:
        wage = earned["basic"] + earned["da"] + round(inp.arrears_pf_wage)
        ceiling = float(pf.get("ceiling") or 15000)
        base = min(wage, ceiling) if pf.get("cap_at_ceiling", True) else wage
        ee_pf = round(base * float(pf.get("employee_rate") or 12) / 100)
        er_total = round(base * float(pf.get("employer_rate") or 12) / 100)
        eps = round(min(wage, ceiling) * float(pf.get("eps_rate") or 8.33) / 100)
        eps = min(eps, er_total)
        employer.update({"pf_wage": round(wage), "pf_base": round(base), "epf": er_total - eps, "eps": eps, "pf_total": er_total,
                         "edli_wage": round(min(wage, ceiling))})
        if ee_pf:
            lines.append({"code": "pf", "label": "Provident Fund", "kind": "deduction", "amount": ee_pf})

    esi = rules.get("esi") or {}
    if esi.get("enabled") and inp.esi_applicable and gross > 0 and full_gross <= float(esi.get("gross_limit") or 21000):
        ee = math.ceil(gross * float(esi.get("employee_rate") or 0.75) / 100)
        er = math.ceil(gross * float(esi.get("employer_rate") or 3.25) / 100)
        employer.update({"esi_wage": round(gross), "esi": er})
        if ee:
            lines.append({"code": "esi", "label": "ESI", "kind": "deduction", "amount": ee})

    pt = rules.get("pt") or {}
    if pt.get("enabled") and inp.pt_applicable:
        amt = pt_amount(gross, pt, inp.month)
        if amt:
            lines.append({"code": "pt", "label": "Professional Tax", "kind": "deduction", "amount": amt})

    tds_rules = rules.get("tds") or {}
    tds_info: dict = {}
    if tds_rules.get("enabled") and inp.tds_applicable:
        regime = inp.regime if inp.regime in ("new", "old") else tds_rules.get("default_regime", "new")
        yearly = full_gross * 12
        if regime == "old":
            sec80c = min(150000.0, ee_pf * 12 + float(inp.declared_80c or 0))
            taxable = yearly - 50000 - sec80c - float(inp.declared_other or 0)
        else:
            taxable = yearly - 75000
        tax = annual_tax(taxable, regime)
        monthly = round(tax / 12)
        tds_info = {"regime": regime, "projected_income": round(yearly), "taxable": round(max(0, taxable)), "annual_tax": tax}
        if monthly:
            lines.append({"code": "tds", "label": "Income Tax (TDS)", "kind": "deduction", "amount": monthly})

    if inp.other_deductions:
        lines.append({"code": "other_deductions", "label": "Other Deductions", "kind": "deduction", "amount": round(inp.other_deductions)})
    deductions = sum(x["amount"] for x in lines if x["kind"] == "deduction")
    return {
        "lines": lines,
        "basic": earned["basic"],
        "gross": gross,
        "allowances": gross - earned["basic"],
        "deductions": deductions,
        "net": gross - deductions,
        "employer": employer,
        "days": days,
        "paid_days": round(paid_days, 2),
        "lop_days": round(lop, 2),
        "arrears": round(inp.arrears),
        "tds": tds_info,
    }


# ---- Statutory heads a salary structure must not also carry -----------------
#
# PF, ESI, professional tax and TDS are worked out by the rules above when the
# school switches them on. A salary structure that also has a manual "Provident
# Fund (Deduction)" head deducted it twice: once as the structure's flat amount,
# once by the rule (sheet round 9, BUG-84). These say which heads those are, so
# Salary Structure refuses them while the rule is on and Assign Salary Structure
# leaves them out of the deductions it copies. The website mirrors this
# (portals/principal/lib/salary-structure.ts statutoryCodeOf): keep them in step.

STATUTORY_LABELS = {"pf": "Provident Fund (EPF)", "esi": "ESI", "pt": "Professional Tax", "tds": "Income Tax (TDS)"}

_STATUTORY_PATTERNS = {
    "pf": re.compile(r"\b(e\.?p\.?f|p\.?f|provident\s+fund)\b", re.I),
    "esi": re.compile(r"\b(esic?|e\.s\.i\.?|employees?'?\s+state\s+insurance)\b", re.I),
    "pt": re.compile(r"\b(professional\s+tax|prof\.?\s*tax|p\.?t)\b", re.I),
    "tds": re.compile(r"\b(t\.?d\.?s|income\s+tax)\b", re.I),
}
_HEAD_TYPE = re.compile(r"\((earning|deduction)\)\s*$", re.I)


def is_deduction_head(label: str) -> bool:
    """Head labels carry their type: "PROVIDENT FUND [003] (Deduction)"."""
    return bool(re.search(r"\(deduction\)", label or "", re.I))


def statutory_code(label: str) -> str | None:
    """Which statutory rule a salary head duplicates, or None. Read from its name
    and code, not its type, so "(Deduction)" never matches anything."""
    name = _HEAD_TYPE.sub("", label or "")
    for code, pat in _STATUTORY_PATTERNS.items():
        if pat.search(name):
            return code
    return None


def rules_on(rules: dict) -> list[str]:
    """The statutory rules this school has switched on, in payslip order."""
    return [k for k in ("pf", "esi", "pt", "tds") if (rules.get(k) or {}).get("enabled")]


def rule_covered_heads(heads: list[str], rules: dict) -> list[tuple[str, str]]:
    """The deduction heads in ``heads`` a switched-on rule already calculates,
    as (head, rule code)."""
    on = set(rules_on(rules))
    out: list[tuple[str, str]] = []
    for h in heads or []:
        if not isinstance(h, str) or not is_deduction_head(h):
            continue
        code = statutory_code(h)
        if code in on:
            out.append((h, code))
    return out


def preview(components: dict, statutory: dict | None, rules: dict, *, month: int, days_in_month: int) -> dict:
    """What a month's payslip comes to for these salary figures under the
    school's rules, before attendance (no loss of pay): for Assign Salary
    Structure to show what the rules will take (sheet round 9, BUG-85).

    ``components`` is what Assign Salary Structure writes (basic / hra / da /
    otherAllowances / deductions); ``statutory`` the employee's own switches
    from Employee Payroll Details (a rule applies unless switched off there)."""
    st = statutory if isinstance(statutory, dict) else {}

    def n(k: str) -> float:
        try:
            v = components.get(k)
            return round(float(v), 2) if v not in (None, "") else 0.0
        except (TypeError, ValueError):
            return 0.0

    def declared(k: str) -> float:
        try:
            return float(st.get(k) or 0)
        except (TypeError, ValueError):
            return 0.0

    flag = lambda k: st.get(k) is not False  # noqa: E731 - as the payroll run reads them
    inp = SlipInput(
        basic=n("basic"), hra=n("hra"), da=n("da"), other=n("otherAllowances"), other_deductions=n("deductions"),
        days_in_month=days_in_month, lop_days=0.0, month=month,
        pf_applicable=flag("pf"), esi_applicable=flag("esi"), pt_applicable=flag("pt"), tds_applicable=flag("tds"),
        regime=str(st.get("regime") or ""), declared_80c=declared("declared_80c"), declared_other=declared("declared_other"),
    )
    out = compute(inp, {**rules, "lop": {"enabled": False}})
    on = rules_on(rules)
    # Rules on for the school but switched off for this employee, so the screen
    # can say why nothing is deducted rather than look broken.
    return {**out, "rules_on": on, "off_for_employee": [k for k in on if st.get(k) is False]}
