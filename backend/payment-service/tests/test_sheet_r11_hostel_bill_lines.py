"""Bug sheet round 11 (Principal), BUG-133: a hostel bill is the room charge + the mess charge,
each a line of the invoice, and the lines always add up to the bill."""

from __future__ import annotations

import os
import sys
from decimal import Decimal
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.fee_hostel import bill_lines  # noqa: E402

D = Decimal


def test_a_whole_month_is_room_plus_mess():
    assert bill_lines(D(3000), D(1500), D(0), D(4500)) == [("room", D(3000)), ("mess", D(1500))]


def test_part_of_a_month_still_adds_up():
    # 16 of 31 days: 1548.39 + 774.19 = 2322.58, billed 2323.
    days, n = 31, 16
    room, mess = D(3000) * n / days, D(1500) * n / days
    total = (room + mess).quantize(D(1))
    lines = bill_lines(room, mess, D(0), total)
    assert lines == [("room", D(1548)), ("mess", D(775))]
    assert sum(v for _, v in lines) == total == D(2323)


def test_no_mess_is_one_room_line():
    assert bill_lines(D(3000), D(0), D(0), D(3000)) == [("room", D(3000))]


def test_a_stay_given_before_the_split_bills_as_one_fee():
    assert bill_lines(D(0), D(0), D(4500), D(4500)) == [("other", D(4500))]


def test_a_move_from_an_old_stay_to_a_new_one_keeps_every_part():
    lines = bill_lines(D("1500.40"), D("750.20"), D("2177.4"), D(4428))
    assert [k for k, _ in lines] == ["room", "mess", "other"]
    assert sum(v for _, v in lines) == D(4428)


def test_nothing_to_bill_has_no_lines():
    assert bill_lines(D(0), D(0), D(0), D(0)) == []
