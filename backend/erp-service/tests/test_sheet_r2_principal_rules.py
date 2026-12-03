"""Principal bug sheet, round 2 (re-test failures): the server-side rules behind
BUG-251, 253, 255, 256, 259, 260, 264, 266, 267 and 353.

Each of these was "fixed" once and failed its re-test: the forms still took
garbage the API accepted. These hold the API to the shapes the forms ask for.
"""

from __future__ import annotations

import os
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes.hostel import RoomIn, check_room  # noqa: E402
from app.name_rules import class_name_problem  # noqa: E402
from app.record_rules import (  # noqa: E402
    check,
    check_against_others,
    check_purchase_order,
    name_problem,
)
from app.transport_rules import check_boarding_stop, check_route, require_boarding_stop  # noqa: E402

STOPS = [{"name": "Green Park", "time": "07:30"}, {"name": "MG Road", "time": "07:45"}]


# ---- BUG-251: Manage Transport Fee Type, the name --------------------------

@pytest.mark.parametrize("name", ["Bus Fee - Zone A", "AC Bus Fee", "Van (North)", "Zone 2 / Route 5", "Bus Fee & Escort"])
def test_bug251_real_fee_type_names_save(name):
    check("fee-transport-fee-type", {"name": name, "mode": "Bus", "session": "2025-26"}, creating=True)


@pytest.mark.parametrize("name", [
    "ab",                      # too short: at least 3
    "B" * 3 + "us fee " * 8,   # over 50 characters
    "Bus@@Fee", "Fee!!!", "<b>Fee</b>", "Fee_type", "$$$ fee",  # stray symbols
    "-Bus fee",                # starts with a symbol
    "aaaab fee", "Busssss",    # one key held down
    "sdfgh", "Fee qwrtzp",     # a keyboard run with no vowel
    "12345",                   # no letters
])
def test_bug251_garbage_fee_type_names_are_refused(name):
    with pytest.raises(AppError):
        check("fee-transport-fee-type", {"name": name, "mode": "Bus", "session": "2025-26"}, creating=True)


def test_bug251_one_fee_type_name_per_session():
    others = [{"name": "Bus Fee - Zone A", "session": "2025-26"}]
    with pytest.raises(AppError, match="already a fee type"):
        check_against_others("fee-transport-fee-type", {"name": "bus  fee - zone a", "session": "2025-26"}, others, changed=None)
    # The same name in another session is another fee type.
    check_against_others("fee-transport-fee-type", {"name": "Bus Fee - Zone A", "session": "2026-27"}, others, changed=None)


def test_bug251_an_old_name_is_not_rejudged_on_an_unrelated_edit():
    stored = {"name": "x", "mode": "Bus", "session": "2025-26", "enabled": True}
    check("fee-transport-fee-type", {**stored, "enabled": False}, creating=False, before=stored)


def test_real_short_names_still_pass():
    # The tighter rule keeps the names the first round let through.
    for n in ("3M", "TV", "Bus 1", "D'Souza Travels", "M/s. Sharma & Sons", "Rhythm Stationers"):
        assert name_problem(n, "Name") is None, n


# ---- BUG-253 / BUG-255: a new route -----------------------------------------

def test_bug253_route_and_stop_names_are_words():
    check_route({"name": "Route 5 North", "fare": 1200, "driver_phone": "9876543210", "stops": STOPS})
    for bad in ({"name": "@@1"}, {"name": "x"}, {"name": "aaaa"}, {"name": "sdfgh"},
                {"name": "Route 1", "stops": [{"name": "Park!!", "time": None}, {"name": "MG Road"}]},
                {"name": "Route 1", "stops": [{"name": "1", "time": None}, {"name": "MG Road"}]}):
        with pytest.raises(AppError):
            check_route(bad)


def test_bug253_stop_times_go_forward():
    with pytest.raises(AppError, match="not after"):
        check_route({"name": "Route 1", "stops": [{"name": "Green Park", "time": "08:00"}, {"name": "MG Road", "time": "07:45"}]})
    check_route({"name": "Route 1", "stops": [{"name": "Green Park", "time": "07:30"}, {"name": "Mid Stop"}, {"name": "MG Road", "time": "07:45"}]})


def test_bug253_the_bus_is_a_registration_number():
    check_route({"name": "Route 1", "vehicle_no": "KA01AB1234"})
    check_route({"name": "Route 1", "vehicle_no": "ka-01 ab 1234"})
    with pytest.raises(AppError, match="registration"):
        check_route({"name": "Route 1", "vehicle_no": "bus one"})
    # An old route keeps its odd number until someone changes it.
    stored = SimpleNamespace(name="Route 1", vehicle_no="bus one", fare=0, driver_phone=None, stops=[], driver_name=None)
    check_route({"vehicle_no": "bus one", "fare": 500}, stored=stored)


def test_bug253_the_driver_is_a_name():
    with pytest.raises(AppError):
        check_route({"name": "Route 1", "driver_name": "@@@"})
    check_route({"name": "Route 1", "driver_name": "Ramesh Kumar"})


def test_bug255_driver_phone_is_a_10_digit_mobile():
    check_route({"name": "Route 1", "driver_phone": "+91 98765 43210"})
    for bad in ("12345", "0123456789", "98765432101"):
        with pytest.raises(AppError):
            check_route({"name": "Route 1", "driver_phone": bad})


def test_bug253_fare_is_0_to_one_lakh():
    for bad in (-1, 100_001):
        with pytest.raises(AppError):
            check_route({"name": "Route 1", "fare": bad})


# ---- BUG-256 / BUG-353: assigning a student ---------------------------------

def test_bug256_a_boarding_stop_is_required():
    assert require_boarding_stop(STOPS, " mg  road ") == "MG Road"
    with pytest.raises(AppError, match="Pick the stop where the student boards"):
        require_boarding_stop(STOPS, None)
    with pytest.raises(AppError, match="Pick the stop where the student boards"):
        require_boarding_stop(STOPS, "   ")
    with pytest.raises(AppError, match="no stops yet"):
        require_boarding_stop([], "Gate 2")
    with pytest.raises(AppError):
        require_boarding_stop(STOPS, "Somewhere Else")


def test_bug256_the_assign_route_uses_the_required_check():
    src = (_HERE.parents[1] / "app" / "api" / "routes" / "transport.py").read_text()
    body = src[src.index("async def assign_student("):src.index('@router.get("/assignments"')]
    assert "stop_name = require_boarding_stop(route.stops, body.stop_name)" in body


def test_bug353_the_drop_off_stop_stays_optional_and_matched():
    assert check_boarding_stop(STOPS, None) is None  # gets off where they board
    assert check_boarding_stop(STOPS, "green park") == "Green Park"
    with pytest.raises(AppError):
        check_boarding_stop(STOPS, "Nowhere")


# ---- BUG-259: class names ----------------------------------------------------

@pytest.mark.parametrize("name", ["1234567", "Class 99999", "aaaa", "sdfgh", "13"])
def test_bug259_more_junk_class_names_are_refused(name):
    assert class_name_problem(name)


@pytest.mark.parametrize("name", ["Class 5", "LKG", "UKG", "XII Science", "12", "Grade 10 (A)", "Nursery", "B.Sc. Year 1"])
def test_bug259_real_class_names_pass(name):
    assert class_name_problem(name) is None


# ---- BUG-260: Rooms & Beds, the room type ------------------------------------

def _room(**kw) -> RoomIn:
    base = {"block": "Boys Block A", "room_no": "101", "floor": "1", "room_type": "AC Double", "beds": 2}
    base.update(kw)
    return RoomIn(**base)


def test_bug260_the_room_type_is_one_of_hostel_setups():
    check_room(_room(room_type="ac double"), room_types=["AC Double"])
    with pytest.raises(AppError, match="not a room type"):
        check_room(_room(room_type="Penthouse"), room_types=["AC Double"])
    with pytest.raises(AppError, match="no room types yet"):
        check_room(_room(room_type="Anything typed"), room_types=[])
    with pytest.raises(AppError, match="Choose the room type"):
        check_room(_room(room_type=""), room_types=["AC Double"])


def test_bug260_the_block_is_one_of_hostel_setups_when_it_lists_blocks():
    check_room(_room(), room_types=["AC Double"], blocks=["Boys Block A"])
    with pytest.raises(AppError, match="not a block"):
        check_room(_room(block="Block Z"), room_types=["AC Double"], blocks=["Boys Block A"])


def test_bug260_hostel_setup_names_are_names():
    with pytest.raises(AppError):
        check("hostel-room-type", {"type": "@@1", "beds": 2, "fee": 100}, creating=True)
    check("hostel-room-type", {"type": "AC Triple", "beds": 3, "fee": 3500}, creating=True)


# ---- BUG-264 / BUG-266: product categories -----------------------------------

@pytest.mark.parametrize("name", ["@@@", "aaaa", "x", "asdfgh", "Cat!!", "_misc", "jkjkjkjk qwrty"])
def test_bug266_garbage_category_names_are_refused(name):
    with pytest.raises(AppError):
        check("inv-category", {"name": name, "parent": ""}, creating=True)


def test_bug266_one_category_per_name():
    with pytest.raises(AppError, match="already a category"):
        check_against_others("inv-category", {"name": " stationery "}, [{"name": "Stationery"}], changed=None)


def test_bug264_a_parent_is_one_of_the_schools_categories():
    others = [{"name": "Stationery"}]
    check_against_others("inv-category", {"name": "Notebooks", "parent": "stationery"}, others, changed=None)
    with pytest.raises(AppError, match="not one of the school's categories"):
        check_against_others("inv-category", {"name": "Notebooks", "parent": "BOOK"}, others, changed=None)
    with pytest.raises(AppError, match="own parent"):
        check_against_others("inv-category", {"name": "Stationery", "parent": "Stationery"}, [], changed=None)
    # A record already filed under a parent that is gone takes other edits.
    check_against_others("inv-category", {"name": "Notebooks", "parent": "BOOK", "enabled": False}, others, changed={"enabled"})


def test_bug266_units_and_suppliers_are_names():
    with pytest.raises(AppError):
        check("inv-unit", {"name": "!!", "code": "X"}, creating=True)
    with pytest.raises(AppError):
        check("inv-supplier", {"name": "City Stationers", "contact": "12345"}, creating=True)
    check("inv-supplier", {"name": "City Stationers", "contact": "+91 98200 00000"}, creating=True)


# ---- BUG-267: purchase orders ------------------------------------------------

NOW = datetime(2026, 11, 23, 10, 0)
PO = {"vendor": "City Stationers", "item": "A4 Paper", "quantity": 10, "unit_cost": 250, "status": "Ordered",
      "expected_date": (NOW.date() + timedelta(days=7)).isoformat()}


def test_bug267_a_real_purchase_order_saves():
    check_purchase_order(dict(PO), creating=True, now=NOW)
    check_purchase_order({**PO, "unit_cost": 0}, creating=True, now=NOW)  # a free sample


@pytest.mark.parametrize("bad", [
    {"quantity": 0}, {"quantity": -3}, {"quantity": 2.5}, {"quantity": "abc"}, {"quantity": None}, {"quantity": 100_001},
    {"unit_cost": -1}, {"unit_cost": "x"}, {"unit_cost": None}, {"unit_cost": 10**8},
    {"expected_date": "2026-11-01"}, {"expected_date": "not a date"}, {"expected_date": "2030-01-01"},
    {"status": "Lost"}, {"category": "@@@"},
])
def test_bug267_garbage_purchase_orders_are_refused(bad):
    with pytest.raises(AppError):
        check_purchase_order({**PO, **bad}, creating=True, now=NOW)


def test_bug267_names_are_checked_through_the_module_rules():
    with pytest.raises(AppError):
        check("purchase-orders", {**PO, "vendor": "asdf"}, creating=True)
    with pytest.raises(AppError):
        check("purchase-orders", {**PO, "item": "@@@"}, creating=True)


def test_bug267_an_old_order_takes_a_status_edit():
    stored = {**PO, "quantity": 0, "expected_date": "2020-01-01"}
    check("purchase-orders", {**stored, "status": "Received"}, creating=False, before=stored)


def test_today_is_not_past():
    check_purchase_order({**PO, "expected_date": date(2026, 11, 23).isoformat()}, creating=True, now=NOW)
