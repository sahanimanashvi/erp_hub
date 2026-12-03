"""Whether a school has paid the platform, from its subscription and payments.

One rule, used by the directory list and the school's profile alike, so the
Payment filter and the profile never disagree:

* cancelled               -> "cancelled"
* trialing                -> "trial"
* past_due or expired     -> "overdue"  (the super admin said so)
* paid until a date:
    - before today        -> "overdue"
    - within DUE_SOON_DAYS -> "due_soon"
    - later               -> "paid"
* no end date             -> "paid" if any payment is recorded, else "not_set"
"""

from __future__ import annotations

from datetime import date

DUE_SOON_DAYS = 15
STATUSES = ("paid", "due_soon", "overdue", "trial", "cancelled", "not_set")
METHODS = ("upi", "bank", "cash", "cheque", "card", "other")


def payment_status(
    subscription_status: str | None, period_end: date | None, *, has_payments: bool, today: date
) -> str:
    sub = (subscription_status or "").lower()
    if sub == "cancelled":
        return "cancelled"
    if sub == "trialing":
        return "trial"
    if sub in ("past_due", "expired"):
        return "overdue"
    if period_end is None:
        return "paid" if has_payments else "not_set"
    if period_end < today:
        return "overdue"
    if (period_end - today).days <= DUE_SOON_DAYS:
        return "due_soon"
    return "paid"
