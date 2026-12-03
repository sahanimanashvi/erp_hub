"""Group fee analytics: one view across every campus a trust runs.

A trust's owner or accountant holds a membership (principal or accountant) in each of its
schools and colleges, and switches between them one at a time everywhere else. This view
reads each of those campuses in its own tenant session — never a cross-tenant query — and
lays them side by side: students, fees billed and collected in the period, the collection
rate, what is still owed and how much of it is overdue, concessions given, and collections
month by month. Only the caller's own memberships are read to decide which campuses count.
"""

from __future__ import annotations

import datetime as dt

from fastapi import APIRouter, Depends, Query
from skolar_common.database import tenant_session
from skolar_common.exceptions import ForbiddenError, ValidationError
from skolar_common.rbac import Principal
from sqlalchemy import text

from app.api import deps
from app.api.deps import current_principal

router = APIRouter(prefix="/api/payments/group", tags=["group-fees"])

ROLES = ("principal", "accountant")


def _f(v) -> float:
    return float(v or 0)


@router.get("/fees")
async def group_fees(
    date_from: dt.date | None = Query(default=None, alias="from"),
    date_to: dt.date | None = Query(default=None, alias="to"),
    principal: Principal = Depends(current_principal),
) -> dict:
    today = dt.date.today()
    t = date_to or today
    f = date_from or dt.date(t.year if t.month >= 4 else t.year - 1, 4, 1)
    if t < f:
        raise ValidationError("The period ends before it starts")
    if principal.user_id is None:
        raise ForbiddenError("Sign in to see your campuses")
    assert deps._session_factory is not None
    # Which campuses: the caller's own active memberships with a role that sees fees.
    async with tenant_session(deps._session_factory, user_id=str(principal.user_id), bypass_rls=True) as s:
        rows = (await s.execute(text(
            "SELECT m.school_id::text AS id, m.role, sc.name, sc.city, sc.institution_type FROM memberships m JOIN schools sc ON sc.id = m.school_id "
            "WHERE m.user_id = CAST(:u AS uuid) AND m.status = 'active' AND m.role = ANY(:r) AND sc.status = 'active' ORDER BY sc.name"),
            {"u": str(principal.user_id), "r": list(ROLES)})).all()
    if not rows:
        raise ForbiddenError("You are not the principal or accountant of any campus")
    months = []
    m = dt.date(f.year, f.month, 1)
    while m <= t and len(months) < 24:
        months.append(m)
        m = dt.date(m.year + (m.month == 12), m.month % 12 + 1, 1)
    campuses = []
    for c in rows:
        # Each campus in its own session, scoped to that school: RLS stays the boundary.
        async with tenant_session(deps._session_factory, school_id=c.id, user_id=str(principal.user_id)) as s:
            w = {"f": f, "t": t}
            billed, concession = (await s.execute(text(
                "SELECT COALESCE(sum(amount), 0), COALESCE(sum(discount), 0) FROM invoices WHERE status <> 'cancelled' AND COALESCE(issued_on, created_at::date) BETWEEN :f AND :t"), w)).one()
            collected = (await s.execute(text(
                "SELECT COALESCE(sum(amount - COALESCE(refunded, 0)), 0) FROM payments WHERE status = 'success' AND COALESCE(paid_on, created_at::date) BETWEEN :f AND :t"), w)).scalar_one()
            owed, overdue, overdue_n = (await s.execute(text(
                "SELECT COALESCE(sum(amount - amount_paid), 0), COALESCE(sum(amount - amount_paid) FILTER (WHERE due_date < :today), 0), "
                "count(*) FILTER (WHERE due_date < :today) FROM invoices WHERE status NOT IN ('cancelled','paid','refunded') AND amount > amount_paid"),
                {"today": today})).one()
            students = (await s.execute(text(
                "SELECT count(*) FROM students WHERE COALESCE(status, 'active') NOT IN ('left','alumni','graduated','transferred','inactive')"))).scalar_one()
            by_month = {r.m: _f(r.v) for r in (await s.execute(text(
                "SELECT date_trunc('month', COALESCE(paid_on, created_at::date))::date AS m, sum(amount - COALESCE(refunded, 0)) AS v FROM payments "
                "WHERE status = 'success' AND COALESCE(paid_on, created_at::date) BETWEEN :f AND :t GROUP BY 1"), w)).all()}
        campuses.append({
            "school_id": c.id, "name": c.name, "city": c.city, "kind": c.institution_type or "school", "role": c.role, "students": students,
            "billed": _f(billed), "collected": _f(collected), "concession": _f(concession), "outstanding": _f(owed), "overdue": _f(overdue),
            "overdue_invoices": overdue_n, "collection_rate": round(_f(collected) / _f(billed) * 100, 1) if _f(billed) else None,
            "per_student_collected": round(_f(collected) / students, 2) if students else None,
            "by_month": [by_month.get(mm, 0.0) for mm in months],
        })
    tot = {k: round(sum(c[k] for c in campuses), 2) for k in ("billed", "collected", "concession", "outstanding", "overdue")}
    tot["students"] = sum(c["students"] for c in campuses)
    tot["collection_rate"] = round(tot["collected"] / tot["billed"] * 100, 1) if tot["billed"] else None
    return {"from": f.isoformat(), "to": t.isoformat(), "months": [mm.isoformat() for mm in months], "campuses": campuses, "total": tot,
            "by_month": [round(sum(c["by_month"][i] for c in campuses), 2) for i in range(len(months))]}

