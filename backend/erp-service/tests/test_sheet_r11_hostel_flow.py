"""Bug sheet round 11 (Principal), Hostel.

BUG-133: giving a bed charges the room's standard charge + the mess charge, kept apart and added up.
BUG-134: the hostel flow: floors per block (rooms go on one), registration, transfer charges.
"""

from __future__ import annotations

import os
import sys
from decimal import Decimal
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from pydantic import ValidationError as PydanticError  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes.hostel import AllocateIn, RoomIn, ShiftIn, check_room  # noqa: E402
from app.hostel_flow import (  # noqa: E402
    floor_choices, floor_fits, is_indian_mobile, monthly_total, registration_view, shift_charges,
)

D = Decimal


# --------------------------------------------------------------------------- BUG-133

def test_monthly_fee_is_room_plus_mess():
    assert monthly_total(3000, 1500) == D("4500.00")
    assert monthly_total("3200.50", "1499.25") == D("4699.75")
    assert monthly_total(3000, None) == D("3000.00")  # no mess


def test_allocation_works_out_the_total_from_its_parts():
    a = AllocateIn(student_id="s", room_id="r", room_fee=D(3000), mess_fee=D(1500))
    assert a.monthly_fee == D("4500.00")
    a = AllocateIn(student_id="s", room_id="r", room_fee=D(3000), mess_fee=D(1500), monthly_fee=D(4500))
    assert a.monthly_fee == D("4500.00")


def test_a_total_that_is_not_room_plus_mess_is_refused():
    with pytest.raises(PydanticError, match="room charge plus the mess charge"):
        AllocateIn(student_id="s", room_id="r", room_fee=D(3000), mess_fee=D(1500), monthly_fee=D(1500))


def test_an_old_client_sending_only_the_total_still_works():
    a = AllocateIn(student_id="s", room_id="r", monthly_fee=D(4500))
    assert a.monthly_fee == D(4500) and a.room_fee is None and a.mess_fee is None


# --------------------------------------------------------------------------- BUG-134 step 3, 6: floors

def test_a_block_of_three_floors_is_ground_one_two():
    assert floor_choices(3) == ["G", "1", "2"]
    assert floor_choices(1) == ["G"]
    assert floor_choices(0) == []


@pytest.mark.parametrize("floor,ok", [("G", True), ("ground", True), ("0", True), ("2", True), ("3", False), ("B1", False), ("", False)])
def test_a_floor_fits_its_block(floor, ok):
    assert floor_fits(floor, 3) is ok


def _room(**kw) -> RoomIn:
    base = {"block": "Block A", "room_no": "101", "floor": "1", "room_type": "Double", "beds": 2}
    base.update(kw)
    return RoomIn(**base)


def test_a_room_must_be_on_one_of_its_blocks_floors():
    floors = {"block a": 3}
    check_room(_room(floor="2"), room_types=["Double"], floors=floors)
    check_room(_room(floor="G"), room_types=["Double"], floors=floors)
    with pytest.raises(AppError, match="has 3 floors"):
        check_room(_room(floor="5"), room_types=["Double"], floors=floors)
    with pytest.raises(AppError, match="has 3 floors"):
        check_room(_room(floor=""), room_types=["Double"], floors=floors)


def test_a_block_without_floors_set_takes_any_floor_as_before():
    check_room(_room(floor="7"), room_types=["Double"], floors={})
    check_room(_room(floor=""), room_types=["Double"], floors=None)


def test_an_old_room_is_not_rechecked_on_an_unrelated_edit():
    from types import SimpleNamespace
    stored = SimpleNamespace(block="Block A", room_no="101", floor="9", room_type="Double")
    check_room(_room(floor="9", beds=3), stored=stored, room_types=["Double"], floors={"block a": 3})


# --------------------------------------------------------------------------- BUG-134 step 13: transfer charges

def test_a_move_with_nothing_given_carries_the_stay_on():
    assert shift_charges(cur_room=D(3000), cur_mess=D(1500), cur_total=D(4500), cur_meal="Veg") == (D("3000.00"), D("1500.00"), D("4500.00"), "Veg")
    # an old stay, split never recorded
    assert shift_charges(cur_room=None, cur_mess=None, cur_total=D(4500), cur_meal=None) == (None, None, D("4500.00"), None)


def test_a_move_to_a_dearer_room_takes_its_charge():
    room, mess, total, meal = shift_charges(cur_room=D(3000), cur_mess=D(1500), cur_total=D(4500), cur_meal="Veg", room_fee=D(5000))
    assert (room, mess, total, meal) == (D("5000.00"), D("1500.00"), D("6500.00"), "Veg")


def test_a_move_of_an_old_stay_needs_both_charges():
    with pytest.raises(AppError, match="give both"):
        shift_charges(cur_room=None, cur_mess=None, cur_total=D(4500), cur_meal=None, room_fee=D(5000))
    assert shift_charges(cur_room=None, cur_mess=None, cur_total=D(4500), cur_meal=None, room_fee=D(5000), mess_fee=D(1000))[2] == D("6000.00")


def test_a_move_dropping_the_mess_charges_no_mess():
    room, mess, total, meal = shift_charges(cur_room=D(3000), cur_mess=D(1500), cur_total=D(4500), cur_meal="Veg",
                                            meal_plan="", meal_given=True)
    assert (room, mess, total, meal) == (D("3000.00"), D("0.00"), D("3000.00"), None)


def test_shift_body_takes_the_new_charges():
    b = ShiftIn(room_id="r", room_fee=D(5000), mess_fee=D(1500))
    assert b.room_fee == D(5000) and "meal_plan" not in b.model_fields_set


# --------------------------------------------------------------------------- BUG-134 step 8: registration

def test_an_allotted_registration_whose_stay_ended_reads_left():
    assert registration_view("allotted", housed=True) == "allotted"
    assert registration_view("allotted", housed=False) == "left"
    assert registration_view("applied", housed=False) == "applied"


@pytest.mark.parametrize("phone,ok", [("9876543210", True), ("+91 98765 43210", True), ("12345", False), ("5876543210", False)])
def test_guardian_mobile(phone, ok):
    assert is_indian_mobile(phone) is ok
