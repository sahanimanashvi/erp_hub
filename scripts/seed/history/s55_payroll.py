"""Every month's salary since April 2024, computed the way the payroll run does.

* Payroll Rules (school_settings "payroll_rules"): loss of pay, PF at 12 % on
  wages up to Rs 15,000, ESI for gross up to Rs 21,000, Karnataka professional
  tax (Rs 200 from Rs 25,000 gross, Rs 300 in February), TDS on the new regime.
* Each person's structure on profile.payroll (components, statutory with UAN /
  ESIC / PAN, bank, pay scale), by designation and years of service; the six
  pay scales; a salary revision every April (5-6 % increments, promotions on
  their own date). The April increments were approved in May, so April was paid
  at the old rate and May carried April's difference as arrears, marked paid in
  May (salary_revisions.arrears_paid_in), exactly as hr.py _pending_arrears does.
* payroll_runs and payslips for 2024-04 .. last month, paid on the month's last
  working day; this month generated and not yet paid. Figures come from
  app/payroll_engine.compute with the run's own inputs: the month's components,
  loss of pay (absences not covered by approved paid leave, plus approved unpaid
  leave - hr.py _lop_days), arrears, and loan instalments (hr.py _loan_emis).
* Loans with their EMI lines from the approval month; closed only when the lines
  add up to the loan. Salary heads and structures, one Salary Payment note a
  month, the salary bell for staff with a login, and the full and final
  settlement for everyone who left (s10_staff wrote their exits).
"""
from __future__ import annotations

import importlib.util
import math
import sys
from calendar import monthrange
from datetime import date, timedelta
from pathlib import Path

import school_calendar as cal
from ctx import Ctx, Jsonb
from s10_plan import FORMER, PAYROLL_FROM, PROMOTIONS, SCALES, basic_2026, grade_of, staff_rows, window

_engine_path = Path(__file__).resolve().parents[3] / "backend" / "erp-service" / "app" / "payroll_engine.py"
_spec = importlib.util.spec_from_file_location("gv_payroll_engine", _engine_path)
engine = importlib.util.module_from_spec(_spec)
sys.modules["gv_payroll_engine"] = engine
_spec.loader.exec_module(engine)  # type: ignore[union-attr]

RULES = {
    "days_basis": "calendar",
    "lop": {"enabled": True},
    "pf": {"enabled": True, "employee_rate": 12.0, "employer_rate": 12.0, "eps_rate": 8.33, "ceiling": 15000,
           "cap_at_ceiling": True},
    "esi": {"enabled": True, "employee_rate": 0.75, "employer_rate": 3.25, "gross_limit": 21000},
    "pt": {"enabled": True, "state": "Karnataka",
           "slabs": [{"from": 0, "to": 24999, "amount": 0}, {"from": 25000, "to": None, "amount": 200}],
           "february_amount": 300},
    "tds": {"enabled": True, "default_regime": "new"},
}
BANKS = [("HDFC Bank", "HDFC", "0001234"), ("State Bank of India", "SBIN", "0040452"), ("Canara Bank", "CNRB", "0002712"),
         ("ICICI Bank", "ICIC", "0000634"), ("Axis Bank", "UTIB", "0001876"), ("Kotak Mahindra Bank", "KKBK", "0008065")]
SALARY_ACCOUNT = "HDFC Bank - Current A/c"
LOANS = [  # employee, amount, instalments, reason, requested, approved (None = pending/rejected), status
    ("EMP-118", 30000, 10, "Two-wheeler repair", date(2024, 8, 28), date(2024, 9, 5), "approved"),
    ("EMP-012", 60000, 12, "Medical expenses", date(2025, 7, 2), date(2025, 7, 10), "approved"),
    ("EMP-105", 100000, 20, "Child's college admission", date(2026, 2, 3), date(2026, 2, 12), "approved"),
    ("EMP-040", 200000, 24, "House renovation", date(2025, 12, 1), None, "rejected"),
    ("EMP-120", 15000, 6, "Family function", date(2026, 11, 20), None, "pending"),
]


def run(ctx: Ctx) -> None:
    ctx.setting("payroll_rules", RULES, merge=False)
    rules = engine.merged_rules(RULES)
    scale_ids = _scales(ctx)
    staff = staff_rows(ctx)
    timeline = {s["id"]: _structure(ctx, s, scale_ids) for s in staff}
    loans = _loans(ctx, staff)
    _payroll(ctx, staff, timeline, loans, rules)
    _settlements(ctx, staff, timeline)
    _heads_and_notes(ctx)


# ── scales and structures ──────────────────────────────────────────────────────
def _scales(ctx: Ctx) -> dict[str, object]:
    out = {}
    for name, lo, hi, pct, notes in SCALES:
        out[name] = ctx.one("""
            INSERT INTO pay_scales (school_id, name, basic_min, basic_max, increment_type, increment_value,
                                    increment_month, notes, active, created_at)
            VALUES (%s,%s,%s,%s,'percent',%s,4,%s,true,%s)
            ON CONFLICT (school_id, name) DO UPDATE
              SET basic_min=EXCLUDED.basic_min, basic_max=EXCLUDED.basic_max, increment_value=EXCLUDED.increment_value,
                  notes=EXCLUDED.notes
            RETURNING id""", (ctx.school, name, lo, hi, pct, notes, ctx.at(date(2024, 3, 20), 12)))
        ctx.count("pay scales")
    return out


def components(basic: int, designation: str) -> dict:
    """The heads Assign Salary Structure writes, from the basic."""
    support = grade_of(designation) == "Support Staff" or designation in ("Front Office Executive",)
    hra = round(basic * (0.30 if support else 0.40))
    da = round(basic * 0.10)
    other = round(basic * (0.12 if support else 0.15) / 50) * 50
    return {"basic": basic, "hra": hra, "da": da, "otherAllowances": other, "deductions": 0}


def _designation_on(s: dict, d: date) -> str:
    """Designation in force on ``d`` (promotions change it)."""
    desig = s["designation"]
    for m in sorted(PROMOTIONS, key=lambda m: m["effective"], reverse=True):
        if m["employee_no"] == s["employee_no"] and m.get("to_designation") and d < m["effective"]:
            desig = m["from_designation"]
    return desig


def _structure(ctx: Ctx, s: dict, scale_ids: dict) -> list[tuple[date, dict, str]]:
    """[(effective from, components, designation)] since PAYROLL_FROM, newest last; writes the revisions."""
    rng = ctx.rng(f"pay:{s['employee_no']}")
    joined, lwd = window(ctx, s)
    pct = {name: p for name, _lo, _hi, p, _n in SCALES}
    # Work backwards from today's basic (or the last one for a leaver).
    ref = lwd or ctx.today
    years = max(0.0, (ref - joined).days / 365.25)
    desig_now = s["designation"]
    basic_now = basic_2026(desig_now, years) + rng.choice([0, 0, 100, 200, 300])
    events: list[tuple[date, str, str]] = []           # (effective, kind, designation after)
    for y in (2025, 2026):
        eff = date(y, 4, 1)
        if joined < eff and (lwd is None or lwd >= eff):
            events.append((eff, "increment", _designation_on(s, eff)))
    for m in PROMOTIONS:
        if m["employee_no"] == s["employee_no"] and m.get("to_designation"):
            events = [e for e in events if e[0] != m["effective"]]
            events.append((m["effective"], "promotion", m["to_designation"]))
    events.sort()
    # Unwind: each event raised basic by the scale's % (a promotion by 12 %).
    basics = [basic_now]
    for eff, kind, desig in reversed(events):
        step = 1.12 if kind == "promotion" else 1 + pct[grade_of(desig)] / 100
        basics.insert(0, int(round(basics[0] / step / 100) * 100))
    start = max(joined, PAYROLL_FROM)
    # (effective, components, designation, first month paid at that rate): an
    # increment approved in May reaches the payroll from May, April as arrears.
    timeline = [(start, components(basics[0], _designation_on(s, start)), _designation_on(s, start), start)]
    for i, (eff, kind, desig) in enumerate(events):
        old, new = timeline[-1][1], components(basics[i + 1], desig)
        timeline.append((eff, new, desig, date(eff.year, 5, 1) if kind == "increment" else eff))
        # Approved in May for April: April paid old, May pays the difference.
        approved = eff + timedelta(days=38) if kind == "increment" else eff - timedelta(days=6)
        arrears, total, pf_total = [], 0, 0
        if kind == "increment":
            diff = sum(new[k] for k in ("basic", "hra", "da", "otherAllowances")) - sum(
                old[k] for k in ("basic", "hra", "da", "otherAllowances"))
            pf = (new["basic"] + new["da"]) - (old["basic"] + old["da"])
            arrears = [{"month": eff.strftime("%Y-%m"), "share": 1, "amount": diff, "pf_wage": pf}]
            total, pf_total = diff, pf
        ctx.upsert_by("salary_revisions", {"school_id": ctx.school, "staff_id": s["id"], "effective_from": eff, "kind": kind}, {
            "old_components": old, "new_components": new, "pay_scale_id": scale_ids[grade_of(desig)],
            "reason": "Annual increment" if kind == "increment" else next(
                m["reason"] for m in PROMOTIONS if m["employee_no"] == s["employee_no"] and m["effective"] == eff),
            "order_no": f"GVS/HR/{eff.year}/INC" if kind == "increment" else next(
                m["order_no"] for m in PROMOTIONS if m["employee_no"] == s["employee_no"] and m["effective"] == eff),
            "arrears": arrears, "arrears_total": total, "arrears_pf_wage": pf_total,
            "arrears_paid_in": (eff + timedelta(days=31)).strftime("%Y-%m") if total else None,
            "created_by": ctx.principal, "created_at": ctx.at(approved, 12)})
        ctx.upsert_by("audit_events", {"school_id": ctx.school, "action": f"salary.{kind}", "entity_id": s["id"],
                                       "created_at": ctx.at(approved, 12)}, {
            "actor_user_id": ctx.principal, "entity_type": "staff",
            "summary": f"{s['first_name']} {s['last_name']}: basic Rs {old['basic']:,} -> Rs {new['basic']:,} from {eff}"})
        ctx.count(f"salary revisions ({kind})")
    # The structure on the profile is the latest one, with the person's statutory and bank details.
    latest_eff, latest, desig, _paid_from = timeline[-1]
    gross = sum(latest[k] for k in ("basic", "hra", "da", "otherAllowances"))
    bank_name, ifsc4, branch = rng.choice(BANKS)
    pan = "".join(rng.choice("ABCDEFGHJKLMNPRSTUVWXYZ") for _ in range(3)) + "P" + (s["last_name"] or "X")[0].upper() \
        + f"{rng.randint(1000, 9999)}" + rng.choice("ABCDEFGHJKLMNPRSTUVWXYZ")
    # Everyone is on the new regime: at these salaries the old one costs more.
    statutory = {"pf": True, "esi": True, "pt": True, "tds": True, "regime": "new",
                 "uan": f"10{rng.randint(10**9, 10**10 - 1)}", "pan": pan}
    if gross <= 21000:
        statutory["esic_no"] = f"{rng.randint(10**9, 10**10 - 1)}"
    payroll = {
        "enabled": True, "salaryType": "Monthly", "payFrequency": "Monthly", "basicSalary": latest["basic"],
        "allowances": gross - latest["basic"], "deductions": 0, "components": latest,
        "template": f"{grade_of(desig)} Structure", "effectiveFrom": latest_eff.strftime("%Y-%m"),
        "remarks": "Annual increment" if latest_eff.month == 4 and latest_eff.year > 2024 else "Assigned on go-live",
        "updatedAt": ctx.at(latest_eff, 12).isoformat(), "statutory": statutory,
        "bank": {"holder": f"{s['first_name']} {s['last_name']}".strip(), "account_no": f"{rng.randint(10**11, 10**12 - 1)}",
                 "ifsc": f"{ifsc4}0{branch[1:]}", "bank_name": bank_name, "pay_mode": "bank"},
        "pay_scale_id": str(scale_ids[grade_of(desig)]),
    }
    if len(timeline) > 1:
        payroll["revised_on"] = latest_eff.isoformat()
    ctx.cur.execute("UPDATE staff SET profile = jsonb_set(profile, '{payroll}', %s) WHERE id=%s", (Jsonb(payroll), s["id"]))
    s["profile"] = {**(s["profile"] or {}), "payroll": payroll}   # the run below reads it
    return timeline


def _components_on(timeline, d: date) -> dict:
    comp = timeline[0][1]
    for _eff, c, _desig, paid_from in timeline:
        if paid_from <= d:
            comp = c
    return comp


# ── loans ──────────────────────────────────────────────────────────────────────
def _loans(ctx: Ctx, staff: list[dict]) -> dict:
    by_emp = {s["employee_no"]: s for s in staff}
    out = {}
    for emp, amount, inst, reason, requested, approved, status in LOANS:
        s = by_emp[emp]
        lid = ctx.upsert_by("staff_loans", {"school_id": ctx.school, "staff_id": s["id"], "requested_at": requested}, {
            "amount": amount, "reason": reason, "installments": inst, "monthly_emi": round(amount / inst),
            "status": status, "approved_at": approved, "approved_by": ctx.principal if approved else None,
            "notes": "Declined: exceeds the six-month salary limit for staff loans" if status == "rejected" else None,
            "created_at": ctx.at(requested, 11)})
        if approved:
            out[s["id"]] = out.get(s["id"], []) + [{"id": lid, "amount": amount, "emi": round(amount / inst),
                                                     "approved": approved, "reason": reason, "recovered": 0}]
        ctx.count("staff loans")
    return out


# ── the monthly runs ───────────────────────────────────────────────────────────
def _months() -> list[date]:
    out, d = [], PAYROLL_FROM
    while True:
        out.append(d)
        d = date(d.year + (d.month == 12), d.month % 12 + 1, 1)
        if d > date(2100, 1, 1):
            break
        if len(out) > 400:
            break
    return out


def _last_working_day(first: date) -> date:
    d = date(first.year, first.month, monthrange(first.year, first.month)[1])
    while d.weekday() >= 5 or d in cal.ALL_CLOSED:
        d -= timedelta(days=1)
    return d


def _payroll(ctx: Ctx, staff: list[dict], timeline: dict, loans: dict, rules: dict) -> None:
    cur = ctx.cur
    this_month = date(ctx.today.year, ctx.today.month, 1)
    months = [m for m in _months() if m <= this_month]
    ids = [s["id"] for s in staff]
    # Inputs the run reads, from what s10_staff wrote.
    absent: dict = {}
    for pid, d in ctx.all("""SELECT person_id, date FROM attendance WHERE school_id=%s AND person_type='staff'
                               AND status='absent' AND person_id = ANY(%s)""", (ctx.school, ids)):
        absent.setdefault((pid, d.strftime("%Y-%m")), set()).add(d)
    paid_leave: dict = {}
    unpaid_leave: dict = {}
    for sid, ltype, f, t in ctx.all("""SELECT staff_id, leave_type, from_date, to_date FROM leave_requests
                                         WHERE school_id=%s AND status='approved' AND staff_id = ANY(%s)""", (ctx.school, ids)):
        d = f
        while d <= t:
            bucket = unpaid_leave if ltype == "unpaid" else paid_leave
            bucket.setdefault((sid, d.strftime("%Y-%m")), set()).add(d)
            d += timedelta(days=1)
    notify = []
    for first in months:
        month = first.strftime("%Y-%m")
        last = date(first.year, first.month, monthrange(first.year, first.month)[1])
        current = first == this_month
        # Generated after school on the month's last working day (this month: the last one so far).
        run_day = _last_working_day(first)
        if current:
            run_day = ctx.today
            while not cal.is_school_day(run_day):
                run_day -= timedelta(days=1)
        generated = ctx.at(run_day, 10, 30) if not current else ctx.at(run_day, 17, 15)
        paid_at = None if current else ctx.at(_last_working_day(first), 16, 30)
        run_id = ctx.one("""
            INSERT INTO payroll_runs (school_id, month, status, run_by, staff_count, total_net, notes, created_at, updated_at)
            VALUES (%s,%s,%s,%s,0,0,%s,%s,%s)
            ON CONFLICT (school_id, month) DO UPDATE SET status=EXCLUDED.status, run_by=EXCLUDED.run_by,
              notes=EXCLUDED.notes, created_at=EXCLUDED.created_at, updated_at=EXCLUDED.updated_at
            RETURNING id""",
            (ctx.school, month, "completed" if current else "paid", ctx.principal,
             None if current else f"Released to {SALARY_ACCOUNT.split(' - ')[0]} on {paid_at:%d %b %Y}",
             generated, paid_at or generated))
        rows = []
        for s in staff:
            joined, lwd = window(ctx, s)
            if joined > last or (lwd is not None and lwd < first):
                continue
            comp = _components_on(timeline[s["id"]], last)
            key = (s["id"], month)
            # Someone who joined or left mid-month is not paid for the days outside it.
            outside = 0
            if joined > first:
                outside += (joined - first).days
            if lwd is not None and lwd < last:
                outside += (last - lwd).days
            lop = len((absent.get(key, set()) - paid_leave.get(key, set())) | unpaid_leave.get(key, set())) + outside
            arrears = {"gross": 0.0, "pf_wage": 0.0}
            promoted_on = {m["effective"] for m in PROMOTIONS if m["employee_no"] == s["employee_no"] and m.get("to_designation")}
            for eff, c, _desig, _paid_from in timeline[s["id"]]:
                if (eff.month == 4 and eff > PAYROLL_FROM and eff not in promoted_on
                        and (eff + timedelta(days=31)).strftime("%Y-%m") == month):
                    prev = _components_on(timeline[s["id"]], eff)  # April's slip, still the old rate
                    arrears["gross"] += sum(c[k] - prev[k] for k in ("basic", "hra", "da", "otherAllowances"))
                    arrears["pf_wage"] += (c["basic"] + c["da"]) - (prev["basic"] + prev["da"])
            st = (s["profile"] or {}).get("payroll", {}).get("statutory") or {}
            inp = engine.SlipInput(
                basic=comp["basic"], hra=comp["hra"], da=comp["da"], other=comp["otherAllowances"],
                other_deductions=comp["deductions"], days_in_month=last.day, lop_days=lop, month=first.month,
                arrears=arrears["gross"], arrears_pf_wage=arrears["pf_wage"], regime=st.get("regime") or "",
                declared_80c=float(st.get("declared_80c") or 0), declared_other=float(st.get("declared_other") or 0))
            r = engine.compute(inp, rules)
            emis = []
            for ln in loans.get(s["id"], []):
                if ln["approved"] <= last:
                    owed = ln["amount"] - ln["recovered"]
                    emi = round(min(ln["emi"] or owed, owed), 2)
                    if emi > 0:
                        ln["recovered"] += emi
                        emis.append({"code": "loan", "loan_id": str(ln["id"]), "kind": "deduction", "amount": emi,
                                     "label": f"Loan instalment — {ln['reason']}"})
            emi_total = round(sum(x["amount"] for x in emis), 2)
            status = "pending" if current else "paid"
            rows.append((ctx.school, run_id, s["id"], month, r["basic"], r["allowances"],
                         round(r["deductions"] + emi_total, 2), round(r["net"] - emi_total, 2), status, paid_at,
                         Jsonb([*r["lines"], *emis]), Jsonb({**r["employer"], **({"tds": r["tds"]} if r["tds"] else {})}),
                         r["gross"], r["days"], r["paid_days"], r["lop_days"], r["arrears"], generated, paid_at or generated))
            if s["user_id"] and not current:
                notify.append((s, month, round(r["net"] - emi_total), paid_at))
        ctx.bulk("payslips", ["school_id", "run_id", "staff_id", "month", "basic", "allowances", "deductions", "net",
                              "status", "paid_at", "lines", "employer", "gross", "working_days", "paid_days", "lop_days",
                              "arrears", "created_at", "updated_at"], rows,
                 conflict="(school_id, staff_id, month)",
                 update=["run_id", "basic", "allowances", "deductions", "net", "status", "paid_at", "lines", "employer",
                         "gross", "working_days", "paid_days", "lop_days", "arrears", "created_at", "updated_at"])
        # A seeded slip for someone not employed that month (an earlier plan) goes.
        employed = [row[2] for row in rows]
        cur.execute("""DELETE FROM payslips WHERE school_id=%s AND month=%s AND staff_id = ANY(%s) AND staff_id <> ALL(%s)""",
                    (ctx.school, month, ids, employed))
        cur.execute("""UPDATE payroll_runs r SET staff_count = t.n, total_net = t.net
                         FROM (SELECT count(*) n, coalesce(sum(net),0) net FROM payslips WHERE school_id=%s AND month=%s) t
                        WHERE r.school_id=%s AND r.month=%s""", (ctx.school, month, ctx.school, month))
        ctx.count("payslips", len(rows))
    ctx.count("payroll runs", len(months))
    # Loans: closed once their lines cover them (hr.py _settle_loans).
    cur.execute("""UPDATE staff_loans l SET status = CASE WHEN rec.total >= l.amount THEN 'closed' ELSE 'approved' END
                     FROM (SELECT l2.id, COALESCE((SELECT SUM((x->>'amount')::numeric) FROM payslips p,
                                  jsonb_array_elements(p.lines) x WHERE p.staff_id = l2.staff_id AND x->>'code' = 'loan'
                                  AND x->>'loan_id' = l2.id::text), 0) AS total
                             FROM staff_loans l2 WHERE l2.school_id=%s AND l2.status IN ('approved','closed')) rec
                    WHERE rec.id = l.id""", (ctx.school,))
    # The salary bell for staff with a login (staff_notices.salary_paid_notice).
    for s, month, net, paid_at in notify:
        label = date(int(month[:4]), int(month[5:]), 1).strftime("%B %Y")
        ctx.upsert_by("notifications", {"school_id": ctx.school, "user_id": s["user_id"], "kind": "salary",
                                        "title": f"Salary for {label} paid"}, {
            "body": f"Your salary for {label} has been released: net pay {_rupees(net)}. The payslip is in Payslips.",
            "created_at": paid_at,
            "read_at": None if paid_at > ctx.at(ctx.today - timedelta(days=25)) else paid_at + timedelta(hours=14)})
        ctx.count("salary notifications")


def _rupees(n) -> str:
    v = round(float(n or 0))
    s = str(abs(v))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups) + "," + tail
    return f"Rs {s}"


# ── full and final settlements ─────────────────────────────────────────────────
def _settlements(ctx: Ctx, staff: list[dict], timeline: dict) -> None:
    """What staff_moves.suggest_settlement would have proposed, saved on each completed exit."""
    by_emp = {s["employee_no"]: s for s in staff}
    for f in FORMER:
        s = by_emp[f["employee_no"]]
        comp = _components_on(timeline[s["id"]], f["lwd"])
        basic, da = comp["basic"], comp["da"]
        gross = basic + da + comp["hra"] + comp["otherAllowances"]
        lines = []
        taken = ctx.one("""SELECT coalesce(sum(days),0) FROM leave_requests WHERE staff_id=%s AND status='approved'
                             AND leave_type <> 'unpaid' AND extract(year FROM from_date)=%s""", (s["id"], f["lwd"].year))
        balance = max(0, 24 - int(taken or 0))
        if balance and f["kind"] != "termination":
            lines.append({"key": "leave_encashment", "label": "Leave encashment", "kind": "payable",
                          "amount": round(balance * (basic + da) / 30),
                          "basis": f"{balance} days left of 24 at (basic + DA) / 30"})
        joined = window(ctx, s)[0]
        months = (f["lwd"].year - joined.year) * 12 + (f["lwd"].month - joined.month) - (1 if f["lwd"].day < joined.day else 0)
        years, rem = months // 12, months % 12
        counted = years + (1 if rem >= 6 else 0)
        if years >= 5:
            lines.append({"key": "gratuity", "label": "Gratuity", "kind": "payable",
                          "amount": min(2000000, round(15 / 26 * (basic + da) * counted)),
                          "basis": f"15/26 x Rs {basic + da:,.0f} (basic + DA) x {counted} years ({years} years {rem} months of service)"})
        served = (f["lwd"] - f["submitted_on"]).days
        short = max(0, f["notice_days"] - served)
        if short and f["kind"] == "resignation":
            lines.append({"key": "notice_recovery", "label": "Notice not served", "kind": "recoverable",
                          "amount": round(short * gross / 30),
                          "basis": f"{short} of {f['notice_days']} days' notice not served, at gross / 30"})
        pay = sum(x["amount"] for x in lines if x["kind"] == "payable")
        rec = sum(x["amount"] for x in lines if x["kind"] == "recoverable")
        doc = {"lines": lines, "payable": pay, "recoverable": rec, "net": pay - rec,
               "saved_on": (f["lwd"] - timedelta(days=3)).isoformat()}
        ctx.cur.execute("UPDATE staff_exits SET settlement=%s WHERE staff_id=%s AND status='completed'", (Jsonb(doc), s["id"]))
        ctx.count("settlements")


# ── salary heads, structures, payment notes ────────────────────────────────────
HEADS = [("Basic Salary", "Earning", "SAL-001"), ("House Rent Allowance", "Earning", "SAL-002"),
         ("Dearness Allowance", "Earning", "SAL-003"), ("Special Allowance", "Earning", "SAL-004"),
         ("Canteen Recovery", "Deduction", "SAL-101")]


def _heads_and_notes(ctx: Ctx) -> None:
    for name, kind, code in HEADS:
        ctx.record("hr-salary-head", {"code": code}, {"name": name, "type": kind, "date": "01 Apr, 2024", "enabled": True},
                   created=ctx.at(date(2024, 3, 25), 11))
    label = {n: f"{n} [{c}] ({k})" for n, k, c in HEADS}
    for name, hra, other in (("Teaching Staff Structure", 40, 15), ("Administrative Staff Structure", 40, 15),
                             ("Support Staff Structure", 30, 12)):
        heads = [label["Basic Salary"], label["House Rent Allowance"], label["Dearness Allowance"], label["Special Allowance"]]
        ctx.record("hr-salary-structure", {"name": name}, {
            "heads": heads,
            "amounts": {label["House Rent Allowance"]: {"mode": "percent", "value": hra},
                        label["Dearness Allowance"]: {"mode": "percent", "value": 10},
                        label["Special Allowance"]: {"mode": "percent", "value": other}},
            "date": "01 Apr, 2024", "enabled": True}, created=ctx.at(date(2024, 3, 25), 12))
        ctx.count("salary structures")
    this_month = date(ctx.today.year, ctx.today.month, 1)
    for first in _months():
        if first >= this_month:
            break
        lwd = _last_working_day(first)
        month = first.strftime("%Y-%m")
        ctx.record("hr-salary-payment", {"month": month}, {
            "mode": "Bank Transfer", "releaseDate": lwd.isoformat(), "account": SALARY_ACCOUNT,
            "financeHead": "Salaries", "remarks": f"Salary for {first:%B %Y} released by NEFT bulk upload"},
            created=ctx.at(lwd, 16, 30))
        ctx.count("salary payment notes")


_ = math
