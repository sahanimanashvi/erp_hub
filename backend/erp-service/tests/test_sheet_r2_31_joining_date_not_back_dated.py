"""Principal BUG-31 (round 2): Add / Edit Employee took a back-dated joining date.

The first fix only kept the date after 1 Jan 1950 (and the 18th birthday, but
Add Employee has no date of birth), so any past day still saved. Now a joining
date before today is taken only for an employee ticked "Already working here"
(profile.joinedEarlier); a new joiner joins today or later.
"""

from __future__ import annotations

import os
import sys
from datetime import timedelta
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes.people import check_joining_date  # noqa: E402
from app.school_clock import school_now  # noqa: E402

TODAY = school_now().date()
YESTERDAY = (TODAY - timedelta(days=1)).isoformat()


@pytest.mark.parametrize("day", [YESTERDAY, "2001-06-01", "1955-01-01"])
def test_a_new_employee_cannot_be_back_dated(day) -> None:
    with pytest.raises(AppError, match="cannot be in the past"):
        check_joining_date({"joiningDate": day})


@pytest.mark.parametrize("day", [TODAY.isoformat(), (TODAY + timedelta(days=30)).isoformat()])
def test_a_new_employee_joins_today_or_later(day) -> None:
    check_joining_date({"joiningDate": day})


def test_an_existing_employee_may_have_joined_earlier() -> None:
    check_joining_date({"joiningDate": "2012-07-01", "joinedEarlier": True})


def test_the_tick_does_not_lift_the_other_limits() -> None:
    with pytest.raises(AppError, match="1950"):
        check_joining_date({"joiningDate": "1949-01-01", "joinedEarlier": True})
    with pytest.raises(AppError, match="18th birthday"):
        check_joining_date({"joiningDate": "2010-01-01", "dob": "2000-01-01", "joinedEarlier": True})


def test_already_working_here_is_not_a_future_date() -> None:
    with pytest.raises(AppError, match="on or before today"):
        check_joining_date({"joiningDate": (TODAY + timedelta(days=5)).isoformat(), "joinedEarlier": True})


def test_an_edit_that_back_dates_the_joining_date_needs_the_tick() -> None:
    before = {"joiningDate": TODAY.isoformat()}
    with pytest.raises(AppError, match="cannot be in the past"):
        check_joining_date({"joiningDate": "2020-01-01"}, before=before)
    check_joining_date({"joiningDate": "2020-01-01", "joinedEarlier": True}, before=before)


def test_an_old_record_is_not_refused_for_a_date_nobody_touched() -> None:
    old = {"joiningDate": "2015-04-01"}
    check_joining_date({**old, "phone": "x"}, before=old)
    # Correcting only the date of birth does not re-open the joining date's day.
    check_joining_date({**old, "dob": "1990-01-01"}, before=old)
