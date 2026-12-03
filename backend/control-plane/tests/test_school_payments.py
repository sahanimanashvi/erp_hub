"""Whether a school has paid the platform: one rule for the directory filter and the profile."""

from datetime import date, timedelta

from app.payments import DUE_SOON_DAYS, payment_status

T = date(2026, 11, 30)


def st(sub: str, end: date | None, paid: bool = False) -> str:
    return payment_status(sub, end, has_payments=paid, today=T)


def test_paid_up_to_a_later_date_is_paid() -> None:
    assert st("active", T + timedelta(days=DUE_SOON_DAYS + 1)) == "paid"


def test_close_to_the_end_is_due_soon() -> None:
    assert st("active", T + timedelta(days=DUE_SOON_DAYS)) == "due_soon"
    assert st("active", T) == "due_soon"


def test_past_the_end_or_marked_due_is_overdue() -> None:
    assert st("active", T - timedelta(days=1)) == "overdue"
    assert st("past_due", T + timedelta(days=90)) == "overdue"
    assert st("expired", None) == "overdue"


def test_trial_and_cancelled_say_so_whatever_the_dates() -> None:
    assert st("trialing", T - timedelta(days=5)) == "trial"
    assert st("cancelled", T + timedelta(days=90), paid=True) == "cancelled"


def test_no_end_date_is_paid_only_once_a_payment_is_recorded() -> None:
    assert st("active", None) == "not_set"
    assert st("active", None, paid=True) == "paid"
