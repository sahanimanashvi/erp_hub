"""What schools pay the platform: plan prices and the SchoolPayment ledger.

The super admin's Billing page, the Dashboard's revenue cards and the
Subscription & Revenue reports all read this one summary, so they cannot
disagree. It used to be three different answers: Billing showed the schools'
own student-fee invoices (money that never reaches the platform), the
Dashboard's "Revenue" card summed the same fee invoices, and the reports
priced every school at a hardcoded ₹4,900 / 12,900 / 29,900 and counted
trials as paying.

Rules, in one place:

* A school's monthly price is its plan's ``price_monthly``, times its student
  count when the plan is priced per student (the count is the one its server
  last reported in a sync).
* MRR counts only schools that are paying: subscription ``active`` or
  ``past_due`` (late, but still a customer). Trials, cancelled and expired
  subscriptions are not revenue. ARR is MRR x 12.
* Whether a school is overdue is ``payments.payment_status`` — the same rule
  the directory's Payment filter uses — not a second copy of it. What an
  overdue school owes is shown as one month at its plan price: the ledger
  records payments, not invoices, so a larger figure would be a guess.
* Archived schools are gone from the platform: they are listed, but no total
  counts them.
* "Expiring" is a paid-until date within EXPIRING_DAYS from today; "expired"
  is one already past, or a subscription marked expired. Cancelled
  subscriptions are neither: nobody is waiting on a renewal.

Pure functions over plain rows, so the rules are tested without a database.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date
from typing import Any

from app.payments import payment_status

EXPIRING_DAYS = 30
PAYING = ("active", "past_due")


def monthly_price(plan: Any, students: int) -> int:
    """Paise per month the school's plan costs it."""
    price = int(plan.price_monthly or 0)
    return price * max(0, int(students or 0)) if plan.price_per_student else price


def _school_row(s: Any, plan: Any, last: Any | None, has_payments: bool, today: date) -> dict:
    price = monthly_price(plan, s.students)
    sub = s.subscription_status
    pay = payment_status(sub, s.period_end, has_payments=has_payments, today=today)
    archived = s.status == "archived"
    days_left = (s.period_end - today).days if s.period_end else None
    expired = sub != "cancelled" and (sub == "expired" or (days_left is not None and days_left < 0))
    expiring = (
        sub not in ("cancelled", "expired")
        and days_left is not None
        and 0 <= days_left <= EXPIRING_DAYS
    )
    return {
        "school_id": str(s.school_id),
        "name": s.name,
        "slug": s.slug,
        "status": s.status,
        "plan_code": s.plan_code,
        "plan_name": plan.name,
        "price_per_student": bool(plan.price_per_student),
        "students": int(s.students or 0),
        "currency": plan.currency,
        "monthly_price": price,
        "subscription_status": sub,
        "period_end": s.period_end,
        "days_left": days_left,
        "payment_status": pay,
        "last_paid_on": last.paid_on if last else None,
        "last_paid_amount": int(last.amount) if last else None,
        # Archived schools are listed for the record and counted nowhere.
        "counts_in_mrr": not archived and sub in PAYING,
        "amount_due": price if (not archived and pay == "overdue") else 0,
        "expiring": not archived and expiring,
        "expired": not archived and expired,
    }


def summarize(
    plans: Iterable[Any],
    schools: Iterable[Any],
    payments: Iterable[Any],
    *,
    today: date,
) -> dict:
    """The platform's revenue: per school, per plan and in total. Amounts in paise.

    ``plans`` are every plan (inactive ones are dropped unless a school is still
    on them), ``schools`` the directory, ``payments`` the whole ledger.
    """
    plans = list(plans)
    by_code = {p.code: p for p in plans}
    month_start = today.replace(day=1)

    last: dict = {}
    collected_month = collected_total = 0
    for p in payments:
        collected_total += int(p.amount)
        if month_start <= p.paid_on <= today:
            collected_month += int(p.amount)
        seen = last.get(p.school_id)
        if seen is None or (p.paid_on, p.created_at) > (seen.paid_on, seen.created_at):
            last[p.school_id] = p

    rows = []
    for s in schools:
        plan = by_code.get(s.plan_code)
        if plan is None:  # cp_schools.plan_code is a foreign key; only a bad fixture lands here
            continue
        rows.append(_school_row(s, plan, last.get(s.school_id), s.school_id in last, today))
    rows.sort(key=lambda r: r["name"].lower())

    live = [r for r in rows if r["status"] != "archived"]
    per_plan = []
    for p in sorted(plans, key=lambda p: (p.sort, p.code)):
        on = [r for r in live if r["plan_code"] == p.code]
        if not p.active and not on:
            continue
        per_plan.append({
            "code": p.code,
            "name": p.name,
            "active": bool(p.active),
            "price_monthly": int(p.price_monthly or 0),
            "price_per_student": bool(p.price_per_student),
            "currency": p.currency,
            "schools": len(on),
            "paid": sum(1 for r in on if r["counts_in_mrr"]),
            "trial": sum(1 for r in on if r["subscription_status"] == "trialing"),
            "mrr": sum(r["monthly_price"] for r in on if r["counts_in_mrr"]),
        })

    mrr = sum(r["monthly_price"] for r in live if r["counts_in_mrr"])
    overdue = [r for r in live if r["payment_status"] == "overdue"]
    return {
        "as_of": today,
        "currency": "INR",
        "expiring_days": EXPIRING_DAYS,
        "totals": {
            "mrr": mrr,
            "arr": mrr * 12,
            "schools": len(live),
            "paying_schools": sum(1 for r in live if r["counts_in_mrr"]),
            "trial_schools": sum(1 for r in live if r["subscription_status"] == "trialing"),
            "collected_this_month": collected_month,
            "collected_total": collected_total,
            "overdue_schools": len(overdue),
            "overdue_amount": sum(r["amount_due"] for r in overdue),
            "expiring_schools": sum(1 for r in live if r["expiring"]),
            "expired_schools": sum(1 for r in live if r["expired"]),
        },
        "plans": per_plan,
        "schools": rows,
    }


__all__ = ["EXPIRING_DAYS", "PAYING", "monthly_price", "summarize"]
