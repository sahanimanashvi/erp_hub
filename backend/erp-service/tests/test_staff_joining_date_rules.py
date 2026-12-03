"""Principal BUG-31: an employee's joining date must be plausible.

Not before 1950, not more than 90 days ahead (school clock), and not before
their 18th birthday when a date of birth is recorded. An edit that leaves the
joining date and date of birth alone is not refused for an old value.
"""

from __future__ import annotations

import os
import sys
from datetime import date, timedelta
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


@pytest.mark.parametrize(("profile", "words"), [
    ({"joiningDate": "1949-12-31"}, "1950"),
    ({"joiningDate": (TODAY + timedelta(days=91)).isoformat()}, "90 days"),
    ({"joiningDate": "2010-06-01", "dob": "1995-03-10"}, "18th birthday"),
    ({"joiningDate": "not a date"}, "as a date"),
])
def test_implausible_joining_dates_are_refused(profile, words) -> None:
    with pytest.raises(AppError, match=words):
        check_joining_date(profile)


# A past joining date is taken for an employee marked as already working here
# (BUG-31 round 2, test_sheet_r2_31_joining_date_not_back_dated.py).
@pytest.mark.parametrize("profile", [
    {},
    {"joiningDate": "1950-01-01", "joinedEarlier": True},
    {"joiningDate": (TODAY + timedelta(days=90)).isoformat()},
    {"joiningDate": "2013-03-10", "dob": "1995-03-10", "joinedEarlier": True},
    {"joiningDate": "2014-02-28", "dob": "1996-02-29", "joinedEarlier": True},
])
def test_plausible_joining_dates_go_through(profile) -> None:
    check_joining_date(profile)


def test_an_edit_that_keeps_an_old_joining_date_is_not_refused() -> None:
    old = {"joiningDate": "1940-01-01", "phone": "x"}
    check_joining_date({**old, "phone": "y"}, before=old)


def test_an_edit_that_changes_the_joining_date_is_checked() -> None:
    with pytest.raises(AppError, match="1950"):
        check_joining_date({"joiningDate": "1945-01-01"}, before={"joiningDate": "2020-01-01"})


def test_adding_a_date_of_birth_rechecks_the_joining_date() -> None:
    with pytest.raises(AppError, match="18th birthday"):
        check_joining_date({"joiningDate": date(2015, 1, 1).isoformat(), "dob": "2000-01-01"},
                           before={"joiningDate": "2015-01-01"})
