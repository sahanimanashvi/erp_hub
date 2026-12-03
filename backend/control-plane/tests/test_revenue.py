"""What schools pay the platform: MRR, the ledger, overdue and expiring (app/revenue.py).

The Billing page, the Dashboard's revenue cards and the Subscription & Revenue
reports all read this summary. Before it, the reports priced every school at a
hardcoded ₹4,900 / 12,900 / 29,900 and counted trials as paying, and Billing
and the Dashboard showed the schools' own student-fee money instead.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta
from types import SimpleNamespace

from app.revenue import EXPIRING_DAYS, monthly_price, summarize

T = date(2026, 12, 10)


def plan(code: str, price: int, *, per_student: bool = False, active: bool = True, sort: int = 0):
    return SimpleNamespace(
        code=code, name=code.title(), price_monthly=price, price_per_student=per_student,
        currency="INR", active=active, sort=sort,
    )


def school(name: str, plan_code: str, sub: str = "active", *, end: date | None = None,
           status: str = "active", students: int = 0):
    return SimpleNamespace(
        school_id=uuid.uuid4(), name=name, slug=name.lower().replace(" ", "-"), status=status,
        plan_code=plan_code, subscription_status=sub, period_end=end, students=students,
    )


def paid(s, amount: int, on: date, at: int = 0):
    return SimpleNamespace(
        school_id=s.school_id, amount=amount, paid_on=on, created_at=datetime(2026, 1, 1, 0, 0, at),
    )


PLANS = [
    plan("basic", 500_000, sort=1),
    plan("premium", 1_000_000, sort=2),
    plan("perkid", 2_000, per_student=True, sort=3),
    plan("legacy", 300_000, active=False, sort=4),
    plan("retired", 100_000, active=False, sort=5),
]
FAR = T + timedelta(days=200)


def run(schools, payments=()):
    return summarize(PLANS, schools, payments, today=T)


def test_per_student_plans_are_priced_by_head_count():
    assert monthly_price(PLANS[2], 250) == 500_000
    assert monthly_price(PLANS[0], 250) == 500_000


def test_mrr_counts_paying_schools_only_never_trials():
    out = run([
        school("A", "premium", end=FAR),
        school("B", "premium", "trialing", end=FAR),
        school("C", "basic", "past_due", end=FAR),
        school("D", "basic", "cancelled"),
        school("E", "basic", "expired"),
        school("F", "perkid", end=FAR, students=100),
    ])
    t = out["totals"]
    assert t["mrr"] == 1_000_000 + 500_000 + 200_000
    assert t["arr"] == t["mrr"] * 12
    assert t["paying_schools"] == 3
    assert t["trial_schools"] == 1
    premium = next(p for p in out["plans"] if p["code"] == "premium")
    counts = (premium["schools"], premium["paid"], premium["trial"], premium["mrr"])
    assert counts == (2, 1, 1, 1_000_000)


def test_every_active_plan_is_listed_even_empty_and_inactive_ones_only_with_schools():
    out = run([school("A", "legacy", end=FAR)])
    codes = [p["code"] for p in out["plans"]]
    assert codes == ["basic", "premium", "perkid", "legacy"]
    assert next(p for p in out["plans"] if p["code"] == "basic")["schools"] == 0


def test_collected_this_month_and_to_date_and_the_last_payment():
    a = school("A", "basic", end=FAR)
    out = run([a], [
        paid(a, 100, date(2026, 10, 5)),
        paid(a, 200, date(2026, 12, 1)),
        paid(a, 300, date(2026, 12, 1), at=5),  # same day, entered later: the last one
    ])
    assert out["totals"]["collected_this_month"] == 500
    assert out["totals"]["collected_total"] == 600
    row = out["schools"][0]
    assert (row["last_paid_on"], row["last_paid_amount"]) == (date(2026, 12, 1), 300)
    assert row["payment_status"] == "paid"


def test_overdue_uses_the_directory_rule_and_owes_a_month_at_plan_price():
    out = run([
        school("Late", "premium", end=T - timedelta(days=3)),
        school("Marked", "basic", "past_due", end=FAR),
        school("Trial over", "basic", "trialing", end=T - timedelta(days=3)),
        school("Fine", "basic", end=FAR),
    ])
    t = out["totals"]
    assert t["overdue_schools"] == 2
    assert t["overdue_amount"] == 1_000_000 + 500_000
    by = {r["name"]: r for r in out["schools"]}
    assert by["Trial over"]["payment_status"] == "trial"
    assert by["Trial over"]["amount_due"] == 0


def test_expiring_within_thirty_days_and_already_expired():
    out = run([
        school("Today", "basic", end=T),
        school("Edge", "basic", end=T + timedelta(days=EXPIRING_DAYS)),
        school("Later", "basic", end=T + timedelta(days=EXPIRING_DAYS + 1)),
        school("Past", "basic", end=T - timedelta(days=1)),
        school("Marked expired", "basic", "expired"),
        school("Cancelled", "basic", "cancelled", end=T - timedelta(days=1)),
    ])
    by = {r["name"]: r for r in out["schools"]}
    assert [n for n, r in by.items() if r["expiring"]] == ["Edge", "Today"]
    assert sorted(n for n, r in by.items() if r["expired"]) == ["Marked expired", "Past"]
    assert out["totals"]["expiring_schools"] == 2
    assert out["totals"]["expired_schools"] == 2


def test_archived_schools_are_listed_but_counted_nowhere():
    gone = school("Gone", "premium", end=T - timedelta(days=40), status="archived")
    out = run([gone, school("Live", "basic", end=FAR)])
    t = out["totals"]
    assert t["schools"] == 1
    assert t["mrr"] == 500_000
    assert t["overdue_schools"] == 0
    assert t["expired_schools"] == 0
    assert next(p for p in out["plans"] if p["code"] == "premium")["schools"] == 0
    assert [r["name"] for r in out["schools"]] == ["Gone", "Live"]


async def test_the_route_reads_plans_directory_and_ledger_without_any_school_scope():
    import os

    os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
    os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
    from app.api.routes import admin
    from app.models import CpSchool, Plan, SchoolPayment

    a = school("A", "basic", end=FAR)
    tables = {Plan: PLANS, CpSchool: [a], SchoolPayment: [paid(a, 700, date.today())]}

    class _DB:
        async def execute(self, stmt):
            rows = tables[stmt.column_descriptions[0]["entity"]]
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: rows))

    out = await admin.platform_revenue(None, _DB())
    assert out["totals"]["collected_total"] == 700
    assert out["schools"][0]["name"] == "A"
