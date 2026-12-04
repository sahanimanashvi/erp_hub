"""Budgets and the capital expenditure plan.

Budget. For a financial year (April to March) the school plans each income and
expense head of its ledger month by month. The accountant drafts it (from scratch,
from last year's budget, or from last year's actual figures with an increase), the
principal approves it, and from then on it is fixed until reopened. The report
puts the plan beside the actual figures, read live from the ledger: for the year,
for the year to date, and for each month, with the variance and how much of each
head is used.

Capex. A capital purchase or project (a new lab, buses, smart boards, a building)
is proposed with its estimate, priority, month and funding; the principal approves,
rejects or defers it (a deferred item is carried into next year's plan); then it is
ordered and completed at its actual cost.
"""

from __future__ import annotations

from datetime import date as date_cls
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal, Role
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require, require_roles
from app.api.routes.ledger import _sync
from app.school_clock import school_now

router = APIRouter(prefix="/api/erp", tags=["budget"])

_books = require(Permission.FEE_MANAGE)   # accountant and principal draw it up
# The principal signs it off. This was ERP_MANAGE, which every office module
# adds (skolar_common/module_access.py), so a transport clerk could approve or
# reopen the year's budget and approve capital spending. It follows the
# principal's role, as the payment gateway's settings do (setup.py).
_approve = require_roles(Role.PRINCIPAL, Role.SUPERADMIN)

MONTHS = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"]


def _fy(v: date_cls | None) -> date_cls:
    """The 1 April that starts the financial year containing (or named by) a date."""
    d = v or date_cls.today()
    return date_cls(d.year if d.month >= 4 else d.year - 1, 4, 1)


def _label(fy: date_cls) -> str:
    return f"{fy.year}-{str(fy.year + 1)[2:]}"


def _elapsed(fy: date_cls) -> int:
    """Months of the year that have begun (0 before it starts, 12 once it is over)."""
    t = date_cls.today()
    if t < fy:
        return 0
    n = (t.year - fy.year) * 12 + t.month - 4 + 1
    return max(0, min(12, n))


def _f(v: Any) -> float:
    return float(v or 0)


async def _actuals(db: AsyncSession, fy: date_cls) -> dict[str, list[float]]:
    """Per income / expense account, its actual for each month of the year (income as credit less debit)."""
    rows = (await db.execute(text(
        "SELECT l.account_id::text AS a, a.acc_type, "
        "(EXTRACT(YEAR FROM e.entry_date) * 12 + EXTRACT(MONTH FROM e.entry_date))::int AS ym, "
        "SUM(l.debit) AS dr, SUM(l.credit) AS cr FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id "
        "JOIN ledger_accounts a ON a.id = l.account_id WHERE a.acc_type IN ('income','expense') "
        "AND e.entry_date >= :f AND e.entry_date < :t GROUP BY 1, 2, 3"
    ), {"f": fy, "t": date_cls(fy.year + 1, 4, 1)})).all()
    base = fy.year * 12 + 4
    out: dict[str, list[float]] = {}
    for r in rows:
        i = int(r.ym) - base
        if 0 <= i < 12:
            amt = _f(r.cr) - _f(r.dr) if r.acc_type == "income" else _f(r.dr) - _f(r.cr)
            out.setdefault(r.a, [0.0] * 12)[i] += round(amt, 2)
    return out


async def _budget(db: AsyncSession, fy: date_cls) -> Any:
    return (await db.execute(text(
        "SELECT id::text AS id, status, notes, approved_at, updated_at FROM budgets WHERE fy_start = :f"), {"f": fy})).first()


async def _capex_summary(db: AsyncSession, fy: date_cls) -> dict:
    r = (await db.execute(text(
        "SELECT COUNT(*) AS n, COALESCE(SUM(est_cost) FILTER (WHERE status = 'proposed'), 0) AS proposed, "
        "COALESCE(SUM(est_cost) FILTER (WHERE status IN ('approved','ordered')), 0) AS committed, "
        "COALESCE(SUM(COALESCE(actual_cost, est_cost)) FILTER (WHERE status = 'completed'), 0) AS spent, "
        "COALESCE(SUM(est_cost) FILTER (WHERE status IN ('approved','ordered','completed')), 0) AS approved "
        "FROM capex_items WHERE fy_start = :f"), {"f": fy})).one()
    return {"items": int(r.n), "proposed": _f(r.proposed), "approved": _f(r.approved), "committed": _f(r.committed), "spent": _f(r.spent)}


@router.get("/budget")
async def budget_report(fy: date_cls | None = None, principal: Principal = Depends(_books), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    fy = _fy(fy)
    await _sync(db, active_school_id(principal))
    b = await _budget(db, fy)
    actual = await _actuals(db, fy)
    accts = (await db.execute(text(
        "SELECT id::text AS id, code, name, acc_type, group_name, active FROM ledger_accounts WHERE acc_type IN ('income','expense') ORDER BY acc_type DESC, code"
    ))).all()
    planned: dict[str, Any] = {}
    if b:
        planned = {r.a: r for r in (await db.execute(text(
            "SELECT account_id::text AS a, months, note FROM budget_lines WHERE budget_id = CAST(:b AS uuid)"), {"b": b.id})).all()}
    n = _elapsed(fy)
    lines, unbudgeted = [], []
    for a in accts:
        act = actual.get(a.id, [0.0] * 12)
        p = planned.get(a.id)
        if p is None:
            if any(act) :
                unbudgeted.append({"account_id": a.id, "code": a.code, "name": a.name, "acc_type": a.acc_type, "group": a.group_name,
                                   "actual": round(sum(act), 2), "actual_months": act})
            continue
        months = [_f(x) for x in p.months]
        annual, done = round(sum(months), 2), round(sum(act), 2)
        ytd_b, ytd_a = round(sum(months[:n]), 2), round(sum(act[:n]), 2)
        # Over budget is bad for an expense and good for income; the sign says which way the money went.
        variance = round((done - annual) if a.acc_type == "income" else (annual - done), 2)
        lines.append({"account_id": a.id, "code": a.code, "name": a.name, "acc_type": a.acc_type, "group": a.group_name, "note": p.note,
                      "months": months, "annual": annual, "actual_months": act, "actual": done, "ytd_budget": ytd_b, "ytd_actual": ytd_a,
                      "variance": variance, "ytd_variance": round((ytd_a - ytd_b) if a.acc_type == "income" else (ytd_b - ytd_a), 2),
                      "used_pct": round(done / annual * 100, 1) if annual else None})

    def tot(kind: str) -> dict:
        ls = [x for x in lines if x["acc_type"] == kind]
        un = sum(x["actual"] for x in unbudgeted if x["acc_type"] == kind)
        return {"budget": round(sum(x["annual"] for x in ls), 2), "actual": round(sum(x["actual"] for x in ls) + un, 2),
                "ytd_budget": round(sum(x["ytd_budget"] for x in ls), 2), "ytd_actual": round(sum(x["ytd_actual"] for x in ls) + un, 2),
                "unbudgeted": round(un, 2)}
    inc, exp = tot("income"), tot("expense")
    return {
        "fy_start": fy.isoformat(), "fy_label": _label(fy), "months": [f"{m} {fy.year if i < 9 else fy.year + 1}" for i, m in enumerate(MONTHS)],
        "elapsed": n, "budget": {"id": b.id, "status": b.status, "notes": b.notes, "approved_at": b.approved_at.isoformat() if b.approved_at else None} if b else None,
        "lines": lines, "unbudgeted": unbudgeted, "income": inc, "expense": exp,
        "surplus": {"budget": round(inc["budget"] - exp["budget"], 2), "actual": round(inc["actual"] - exp["actual"], 2),
                    "ytd_budget": round(inc["ytd_budget"] - exp["ytd_budget"], 2), "ytd_actual": round(inc["ytd_actual"] - exp["ytd_actual"], 2)},
        "capex": await _capex_summary(db, fy),
        "accounts": [{"account_id": a.id, "code": a.code, "name": a.name, "acc_type": a.acc_type, "group": a.group_name} for a in accts if a.active],
    }


class LineIn(BaseModel):
    account_id: str
    months: list[Decimal] = Field(min_length=12, max_length=12)
    note: str | None = Field(default=None, max_length=300)


class BudgetIn(BaseModel):
    fy_start: date_cls
    notes: str | None = Field(default=None, max_length=2000)
    lines: list[LineIn] = Field(max_length=500)


@router.put("/budget")
async def save_budget(body: BudgetIn, principal: Principal = Depends(_books), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    fy = _fy(body.fy_start)
    sid = active_school_id(principal)
    b = await _budget(db, fy)
    if b and b.status == "approved":
        raise ConflictError("This budget is approved; the principal must reopen it before it can change")
    if any(m < 0 for ln in body.lines for m in ln.months):
        raise ValidationError("Budget amounts can't be negative")
    ids = list({ln.account_id for ln in body.lines})
    if len(ids) != len(body.lines):
        raise ValidationError("An account appears twice")
    ok = {r[0] for r in (await db.execute(text(
        "SELECT id::text FROM ledger_accounts WHERE id = ANY(CAST(:i AS uuid[])) AND acc_type IN ('income','expense')"), {"i": ids or ["00000000-0000-0000-0000-000000000000"]})).all()}
    if len(ok) != len(ids):
        raise ValidationError("A budget is set on income and expense accounts only")
    if b is None:
        bid = (await db.execute(text(
            "INSERT INTO budgets (school_id, fy_start, notes, created_by) VALUES (:s, :f, :n, :by) RETURNING id::text"
        ), {"s": sid, "f": fy, "n": (body.notes or "").strip() or None, "by": principal.user_id})).scalar_one()
    else:
        bid = b.id
        await db.execute(text("UPDATE budgets SET notes = :n, updated_at = now() WHERE id = CAST(:b AS uuid)"), {"n": (body.notes or "").strip() or None, "b": bid})
    # The draft is replaced by what was sent: a head taken off the budget is no longer planned.
    await db.execute(text("DELETE FROM budget_lines WHERE budget_id = CAST(:b AS uuid) AND NOT (account_id = ANY(CAST(:i AS uuid[])))"),
                     {"b": bid, "i": ids or ["00000000-0000-0000-0000-000000000000"]})
    for ln in body.lines:
        await db.execute(text(
            "INSERT INTO budget_lines (school_id, budget_id, account_id, months, note) VALUES (:s, CAST(:b AS uuid), CAST(:a AS uuid), CAST(:m AS numeric[]), :n) "
            "ON CONFLICT (budget_id, account_id) DO UPDATE SET months = EXCLUDED.months, note = EXCLUDED.note, updated_at = now()"
        ), {"s": sid, "b": bid, "a": ln.account_id, "m": [float(x) for x in ln.months], "n": (ln.note or "").strip() or None})
    return {"id": bid, "lines": len(body.lines)}


@router.post("/budget/{budget_id}/approve")
async def approve_budget(budget_id: str, principal: Principal = Depends(_approve), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    n = (await db.execute(text("SELECT COUNT(*) FROM budget_lines WHERE budget_id = CAST(:b AS uuid)"), {"b": budget_id})).scalar_one()
    if not n:
        raise ValidationError("The budget has no lines yet")
    res = await db.execute(text(
        "UPDATE budgets SET status = 'approved', approved_by = :by, approved_at = now(), updated_at = now() "
        "WHERE id = CAST(:b AS uuid) AND status = 'draft' RETURNING fy_start"), {"b": budget_id, "by": principal.user_id})
    fy = res.scalar_one_or_none()
    if fy is None:
        raise NotFoundError("No draft budget with that id")
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="budget.approve",
                       entity_type="budget", entity_id=budget_id, summary=f"Budget {_label(fy)} approved")
    return {"id": budget_id, "status": "approved"}


class ReopenIn(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


@router.post("/budget/{budget_id}/reopen")
async def reopen_budget(budget_id: str, body: ReopenIn, principal: Principal = Depends(_approve), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    fy = (await db.execute(text(
        "UPDATE budgets SET status = 'draft', updated_at = now() WHERE id = CAST(:b AS uuid) AND status = 'approved' RETURNING fy_start"
    ), {"b": budget_id})).scalar_one_or_none()
    if fy is None:
        raise NotFoundError("No approved budget with that id")
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="budget.reopen",
                       entity_type="budget", entity_id=budget_id, summary=f"Budget {_label(fy)} reopened: {body.reason.strip()}")
    return {"id": budget_id, "status": "draft"}


@router.get("/budget/suggest")
async def suggest(fy: date_cls, basis: str = Query(default="actuals", pattern=r"^(actuals|budget)$"),
                  uplift_pct: float = Query(default=0, ge=-50, le=100), principal: Principal = Depends(_books),
                  db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    """Lines for a new year's draft: last year's budget or its actual figures, raised by a percentage. Nothing is saved."""
    prev = date_cls(_fy(fy).year - 1, 4, 1)
    k = 1 + uplift_pct / 100
    if basis == "budget":
        b = await _budget(db, prev)
        if b is None:
            raise NotFoundError(f"There is no budget for {_label(prev)}")
        rows = (await db.execute(text("SELECT account_id::text AS a, months FROM budget_lines WHERE budget_id = CAST(:b AS uuid)"), {"b": b.id})).all()
        src = {r.a: [_f(x) for x in r.months] for r in rows}
    else:
        await _sync(db, active_school_id(principal))
        src = await _actuals(db, prev)
    return [{"account_id": a, "months": [max(0.0, round(x * k / 100) * 100) for x in m]} for a, m in src.items() if any(m)]


# --------------------------------------------------------------------------- capex

CATEGORIES = ("building", "furniture", "it", "lab", "vehicle", "sports", "library", "equipment", "other")


class CapexIn(BaseModel):
    fy_start: date_cls
    title: str = Field(min_length=3, max_length=200)
    category: str = Field(default="other", pattern=r"^(" + "|".join(CATEGORIES) + r")$")
    department: str | None = Field(default=None, max_length=80)
    priority: str = Field(default="medium", pattern=r"^(high|medium|low)$")
    est_cost: Decimal = Field(gt=0, le=Decimal("1000000000"))
    planned_month: date_cls | None = None
    funding: str = Field(default="own_funds", pattern=r"^(own_funds|loan|grant|donation|fee_reserve)$")
    justification: str | None = Field(default=None, max_length=2000)


class DecideIn(BaseModel):
    decision: str = Field(pattern=r"^(approve|reject|defer)$")
    note: str | None = Field(default=None, max_length=500)


class ProgressIn(BaseModel):
    status: str = Field(pattern=r"^(ordered|completed)$")
    vendor: str | None = Field(default=None, max_length=160)
    actual_cost: Decimal | None = Field(default=None, ge=0, le=Decimal("1000000000"))
    completed_on: date_cls | None = None


_CAPEX_COLS = ("id::text AS id, fy_start, title, category, department, priority, est_cost, planned_month, funding, justification, vendor, "
               "status, decision_note, decided_at, actual_cost, completed_on, created_at")


def _capex_out(r: Any) -> dict:
    return {"id": r.id, "fy_start": r.fy_start.isoformat(), "title": r.title, "category": r.category, "department": r.department,
            "priority": r.priority, "est_cost": _f(r.est_cost), "planned_month": r.planned_month.isoformat()[:7] if r.planned_month else None,
            "funding": r.funding, "justification": r.justification, "vendor": r.vendor, "status": r.status, "decision_note": r.decision_note,
            "decided_at": r.decided_at.isoformat() if r.decided_at else None,
            "actual_cost": _f(r.actual_cost) if r.actual_cost is not None else None,
            "completed_on": r.completed_on.isoformat() if r.completed_on else None,
            "over_by": round(_f(r.actual_cost) - _f(r.est_cost), 2) if r.actual_cost is not None else None}


async def _capex(db: AsyncSession, cid: str) -> Any:
    r = (await db.execute(text(f"SELECT {_CAPEX_COLS} FROM capex_items WHERE id = CAST(:i AS uuid)"), {"i": cid})).first()
    if r is None:
        raise NotFoundError("Capex item not found")
    return r


def check_completed_on(on: date_cls | None, today: date_cls) -> None:
    """Work is recorded as finished on a day that has come (Principal BUG-246)."""
    if on is not None and on > today:
        raise ValidationError("The completion date cannot be in the future")


def _check_month(fy: date_cls, m: date_cls | None) -> date_cls | None:
    if m is None:
        return None
    m = m.replace(day=1)
    if not fy <= m < date_cls(fy.year + 1, 4, 1):
        raise ValidationError(f"The planned month must fall in {_label(fy)} (April to March)")
    return m


@router.get("/capex")
async def list_capex(fy: date_cls | None = None, _: Principal = Depends(_books), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    fy = _fy(fy)
    rows = (await db.execute(text(
        f"SELECT {_CAPEX_COLS} FROM capex_items WHERE fy_start = :f ORDER BY CASE status WHEN 'proposed' THEN 0 WHEN 'approved' THEN 1 "
        "WHEN 'ordered' THEN 2 WHEN 'completed' THEN 3 ELSE 4 END, CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, planned_month NULLS LAST"
    ), {"f": fy})).all()
    items = [_capex_out(r) for r in rows]
    by_cat: dict[str, float] = {}
    for x in items:
        if x["status"] in ("approved", "ordered", "completed"):
            by_cat[x["category"]] = by_cat.get(x["category"], 0) + (x["actual_cost"] if x["actual_cost"] is not None else x["est_cost"])
    return {"fy_start": fy.isoformat(), "fy_label": _label(fy), "items": items, "summary": await _capex_summary(db, fy),
            "by_category": [{"category": k, "amount": round(v, 2)} for k, v in sorted(by_cat.items(), key=lambda kv: -kv[1])]}


@router.post("/capex", status_code=status.HTTP_201_CREATED)
async def propose_capex(body: CapexIn, principal: Principal = Depends(_books), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    fy = _fy(body.fy_start)
    cid = (await db.execute(text(
        "INSERT INTO capex_items (school_id, fy_start, title, category, department, priority, est_cost, planned_month, funding, justification, created_by) "
        "VALUES (:s, :f, :t, :c, :d, :p, :e, :m, :fu, :j, :by) RETURNING id::text"
    ), {"s": active_school_id(principal), "f": fy, "t": body.title.strip(), "c": body.category, "d": (body.department or "").strip() or None,
        "p": body.priority, "e": body.est_cost, "m": _check_month(fy, body.planned_month), "fu": body.funding,
        "j": (body.justification or "").strip() or None, "by": principal.user_id})).scalar_one()
    return _capex_out(await _capex(db, cid))


@router.put("/capex/{capex_id}")
async def edit_capex(capex_id: str, body: CapexIn, _: Principal = Depends(_books), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    cur = await _capex(db, capex_id)
    if cur.status != "proposed":
        raise ConflictError("Only a proposal still waiting for a decision can be edited")
    await db.execute(text(
        "UPDATE capex_items SET title = :t, category = :c, department = :d, priority = :p, est_cost = :e, planned_month = :m, funding = :fu, "
        "justification = :j, updated_at = now() WHERE id = CAST(:i AS uuid)"
    ), {"i": capex_id, "t": body.title.strip(), "c": body.category, "d": (body.department or "").strip() or None, "p": body.priority,
        "e": body.est_cost, "m": _check_month(cur.fy_start, body.planned_month), "fu": body.funding, "j": (body.justification or "").strip() or None})
    return _capex_out(await _capex(db, capex_id))


@router.post("/capex/{capex_id}/decide")
async def decide_capex(capex_id: str, body: DecideIn, principal: Principal = Depends(_approve), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    cur = await _capex(db, capex_id)
    if cur.status != "proposed":
        raise ConflictError(f"This item is already {cur.status}")
    if body.decision in ("reject", "defer") and not (body.note or "").strip():
        raise ValidationError("Give a reason, so whoever proposed it knows")
    new = {"approve": "approved", "reject": "rejected", "defer": "deferred"}[body.decision]
    await db.execute(text(
        "UPDATE capex_items SET status = :st, decision_note = :n, decided_by = :by, decided_at = now(), updated_at = now() WHERE id = CAST(:i AS uuid)"
    ), {"st": new, "n": (body.note or "").strip() or None, "by": principal.user_id, "i": capex_id})
    carried = None
    if new == "deferred":
        # Carried into next year's plan as a fresh proposal, the same month a year on.
        nxt = date_cls(cur.fy_start.year + 1, 4, 1)
        pm = cur.planned_month.replace(year=cur.planned_month.year + 1) if cur.planned_month else None
        carried = (await db.execute(text(
            "INSERT INTO capex_items (school_id, fy_start, title, category, department, priority, est_cost, planned_month, funding, justification, created_by) "
            "SELECT school_id, :f, title, category, department, priority, est_cost, :m, funding, :why, created_by "
            "FROM capex_items WHERE id = CAST(:i AS uuid) RETURNING id::text"
        ), {"f": nxt, "m": pm, "i": capex_id,
            "why": "\n".join(x for x in (cur.justification, f"Deferred from {_label(cur.fy_start)}: {(body.note or '').strip()}") if x)})).scalar_one()
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action=f"capex.{body.decision}",
                       entity_type="capex", entity_id=capex_id, summary=f"{cur.title}: {new}" + (f" ({body.note.strip()})" if body.note else ""))
    out = _capex_out(await _capex(db, capex_id))
    out["carried_to"] = carried
    return out


@router.post("/capex/{capex_id}/progress")
async def progress_capex(capex_id: str, body: ProgressIn, principal: Principal = Depends(_books), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    cur = await _capex(db, capex_id)
    if body.status == "ordered" and cur.status != "approved":
        raise ConflictError("Only an approved item can be ordered")
    if body.status == "completed":
        if cur.status not in ("approved", "ordered"):
            raise ConflictError("Only an approved or ordered item can be completed")
        if body.actual_cost is None:
            raise ValidationError("Give what it actually cost")
        check_completed_on(body.completed_on, school_now().date())
    await db.execute(text(
        "UPDATE capex_items SET status = CAST(:st AS varchar), vendor = COALESCE(CAST(:v AS varchar), vendor), "
        "actual_cost = COALESCE(CAST(:a AS numeric), actual_cost), "
        "completed_on = CASE WHEN CAST(:st AS varchar) = 'completed' THEN COALESCE(CAST(:c AS date), CURRENT_DATE) ELSE completed_on END, updated_at = now() "
        "WHERE id = CAST(:i AS uuid)"
    ), {"st": body.status, "v": (body.vendor or "").strip() or None, "a": body.actual_cost, "c": body.completed_on, "i": capex_id})
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action=f"capex.{body.status}",
                       entity_type="capex", entity_id=capex_id, summary=f"{cur.title}: {body.status}"
                       + (f" for Rs {body.actual_cost:,.0f}" if body.actual_cost is not None else ""))
    return _capex_out(await _capex(db, capex_id))
