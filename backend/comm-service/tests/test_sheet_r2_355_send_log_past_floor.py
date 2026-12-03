"""Principal BUG-355, second round: the Recent sends date filter restricts the
past as well as the future.

The first fix refused a From after the To and a day still to come, but any day
back to year 1 was taken - a year typed as 0202 or 2002 for 2026 listed nothing
and said nothing. Neither end may now be more than five years back, on the
server as on the screen (the same words), and the floor of a 29 February is
the 28th.
"""

from __future__ import annotations

import os
from datetime import date

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes.outbound import (  # noqa: E402
    SEND_LOG_YEARS_BACK,
    send_log_earliest,
    sent_between,
)
from skolar_common.exceptions import ValidationError  # noqa: E402

TODAY = date(2026, 11, 23)


def test_the_floor_is_five_years_back() -> None:
    assert SEND_LOG_YEARS_BACK == 5
    assert send_log_earliest(TODAY) == date(2021, 11, 23)
    assert send_log_earliest(date(2028, 2, 29)) == date(2023, 2, 28)


def test_the_floor_itself_is_allowed() -> None:
    start, end = sent_between(date(2021, 11, 23), date(2021, 11, 30), TODAY)
    assert start is not None and end is not None


@pytest.mark.parametrize(
    ("date_from", "date_to", "why"),
    [
        (date(202, 1, 1), None, "The From date can be at most 5 years back."),
        (date(2021, 11, 22), TODAY, "The From date can be at most 5 years back."),
        (None, date(2002, 3, 4), "The To date can be at most 5 years back."),
    ],
)
def test_older_days_are_refused_in_words(date_from, date_to, why) -> None:
    with pytest.raises(ValidationError, match=why):
        sent_between(date_from, date_to, TODAY)


def test_the_first_rounds_rules_still_hold() -> None:
    with pytest.raises(ValidationError, match="cannot be in the future"):
        sent_between(date(2026, 11, 24), None, TODAY)
    with pytest.raises(ValidationError, match="cannot be after the To date"):
        sent_between(date(2026, 11, 20), date(2026, 11, 10), TODAY)
