"""Principal BUG-116 to BUG-119, BUG-121: Front Office visitor and service
request rules, held by the API."""

from __future__ import annotations

import os
import sys
from datetime import datetime, timedelta
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.record_rules import check_service_request, check_visitor  # noqa: E402
from app.school_clock import school_now  # noqa: E402

NOW = school_now().replace(hour=14, minute=0, second=0, microsecond=0)
TODAY = NOW.date().isoformat()


def _v(**kw):
    base = {"name": "Ravi Kumar", "phone": "9876543210", "purpose": "Meeting", "visit_date": TODAY, "in_time": "10:00"}
    base.update(kw)
    return base


def _check(data, same_day=(), creating=True, now: datetime = NOW):
    check_visitor(data, creating=creating, same_day=list(same_day), now=now)


@pytest.mark.parametrize("phone", ["98765", "98765432101", "98765abcde", "1234567890"])
def test_a_phone_is_a_ten_digit_mobile(phone) -> None:
    with pytest.raises(AppError, match="10-digit"):
        _check(_v(phone=phone))


def test_a_future_visit_date_is_refused() -> None:
    with pytest.raises(AppError, match="future"):
        _check(_v(visit_date=(NOW.date() + timedelta(days=1)).isoformat()))


def test_an_in_time_later_than_now_today_is_refused() -> None:
    with pytest.raises(AppError, match="later than now"):
        _check(_v(in_time="16:30"))


def test_out_time_after_in_time() -> None:
    with pytest.raises(AppError, match="after the in time"):
        _check(_v(in_time="11:00", out_time="10:30"))


def test_the_same_person_at_the_same_time_is_refused() -> None:
    with pytest.raises(AppError, match="already logged in at 10:00"):
        _check(_v(), same_day=[_v(out_time="10:30")])


def test_still_checked_in_is_refused() -> None:
    with pytest.raises(AppError, match="still checked in"):
        _check(_v(in_time="12:00"), same_day=[_v(in_time="10:00")])


def test_two_people_at_the_same_time_are_fine() -> None:
    _check(_v(), same_day=[_v(name="Asha", phone="9123456780")])


def test_a_second_visit_after_checking_out_is_fine() -> None:
    _check(_v(in_time="12:00"), same_day=[_v(in_time="10:00", out_time="11:00")])


def test_id_proof_needs_its_number_and_a_known_type() -> None:
    with pytest.raises(AppError, match="Aadhaar number"):
        _check(_v(id_type="Aadhaar"))
    with pytest.raises(AppError, match="ID proof is one of"):
        _check(_v(id_type="Library card", id_number="1"))
    _check(_v(id_type="Aadhaar", id_number="1234 5678 9012"))


def test_a_missing_visit_date_on_create_is_today() -> None:
    d = _v()
    del d["visit_date"]
    _check(d)
    assert d["visit_date"] == TODAY


def test_a_service_request_date_is_not_future() -> None:
    with pytest.raises(AppError, match="future"):
        check_service_request({"requested_on": (NOW.date() + timedelta(days=2)).isoformat()}, creating=True, now=NOW)
    d: dict = {}
    check_service_request(d, creating=True, now=NOW)
    assert d["requested_on"] == TODAY
