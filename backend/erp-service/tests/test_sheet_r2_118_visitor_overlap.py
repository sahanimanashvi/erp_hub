"""Principal BUG-118 (re-test): one visitor cannot be logged into a second
visit that overlaps one they are already in.

The earlier rule only refused the same in time, or a later in time while the
first visit was open. The same person could still be logged in at an earlier
time on top of an open visit, or inside a visit that had an out time, and a
visit saved before Visit Date was on the form never counted at all.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import records as routes  # noqa: E402
from app.record_rules import check_visitor  # noqa: E402
from app.school_clock import school_now  # noqa: E402

NOW = school_now().replace(hour=14, minute=0, second=0, microsecond=0)
TODAY = NOW.date().isoformat()


def _v(**kw):
    base = {"name": "Ravi Kumar", "phone": "9876543210", "purpose": "Meeting", "visit_date": TODAY, "in_time": "10:00"}
    base.update(kw)
    return base


def _check(data, same_day=(), creating=True, changed=None):
    check_visitor(data, creating=creating, same_day=list(same_day), now=NOW, changed=changed)


def test_an_earlier_in_time_on_top_of_an_open_visit_is_refused() -> None:
    with pytest.raises(AppError, match="still checked in from 11:00"):
        _check(_v(in_time="09:30"), same_day=[_v(in_time="11:00")])


def test_a_visit_inside_a_closed_visit_is_refused() -> None:
    with pytest.raises(AppError, match="already logged in from 10:00 to 12:00"):
        _check(_v(in_time="11:00", out_time="11:30"), same_day=[_v(in_time="10:00", out_time="12:00")])


def test_a_visit_wrapping_a_closed_visit_is_refused() -> None:
    with pytest.raises(AppError, match="overlaps this visit"):
        _check(_v(in_time="09:00", out_time="13:00"), same_day=[_v(in_time="10:00", out_time="11:00")])


def test_the_same_number_typed_differently_is_the_same_person() -> None:
    with pytest.raises(AppError, match="still checked in"):
        _check(_v(in_time="12:00"), same_day=[_v(in_time="10:00", phone="+91 98765 43210")])


def test_back_to_back_visits_are_fine() -> None:
    _check(_v(in_time="11:00", out_time="12:00"), same_day=[_v(in_time="10:00", out_time="11:00")])
    _check(_v(in_time="09:00", out_time="10:00"), same_day=[_v(in_time="10:30")])


def test_another_person_at_the_same_time_is_fine() -> None:
    _check(_v(in_time="10:30"), same_day=[_v(in_time="10:00", name="Asha", phone="9123456780")])


def test_checking_out_an_old_duplicate_is_not_refused() -> None:
    # Only the out time changes: the visit is being closed, not logged again.
    _check(_v(in_time="10:00", out_time="11:00"), same_day=[_v(in_time="10:05")], creating=False, changed={"out_time"})


def test_undated_visits_of_the_day_are_read_too() -> None:
    sql = str(routes._on_day("visit_date", TODAY).compile(compile_kwargs={"literal_binds": False}))
    assert "created_at" in sql and " OR " in sql.upper()


def test_a_bad_day_falls_back_to_the_dated_match() -> None:
    sql = str(routes._on_day("visit_date", "not-a-day"))
    assert "created_at" not in sql
