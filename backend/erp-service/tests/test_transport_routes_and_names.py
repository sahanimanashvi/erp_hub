"""Principal BUG-253, BUG-255 to BUG-259: routes, boarding stops, seat counts,
and the session and class names every picker lists."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.name_rules import class_name_problem, session_name_problem  # noqa: E402
from app.transport_rules import check_boarding_stop, check_route, usable_seats  # noqa: E402

STOPS = [{"name": "Green Park", "time": "07:30"}, {"name": "MG Road", "time": None}]


def test_a_new_route_is_held_to_real_values():
    check_route({"name": "Route 5 North", "fare": 1200, "driver_phone": "9876543210", "stops": STOPS})
    for bad in ({"name": "@@##"}, {"name": "asdf"}, {"name": "Route 1", "fare": -5}, {"name": "Route 1", "fare": 10**7},
                {"name": "Route 1", "driver_phone": "12345"},
                {"name": "Route 1", "stops": [{"name": "Park", "time": "7.30"}]},
                {"name": "Route 1", "stops": [{"name": "Park"}, {"name": "park"}]},
                {"name": "Route 1", "stops": [{"name": "  "}]}):
        with pytest.raises(AppError):
            check_route(bad)


def test_an_old_route_takes_a_fare_edit():
    stored = SimpleNamespace(name="xx", fare=0, driver_phone="123", stops=[{"name": "P", "time": "7.30"}])
    check_route({"name": "xx", "fare": 900, "driver_phone": "123", "stops": [{"name": "P", "time": "7.30"}]}, stored=stored)
    with pytest.raises(AppError):
        check_route({"stops": [{"name": "P", "time": "7.30"}, {"name": "Q", "time": "8.15"}]}, stored=stored)


def test_a_student_boards_at_one_of_the_routes_stops():
    # Typed text from the installed app: spacing and case do not matter, the route's spelling is stored.
    assert check_boarding_stop(STOPS, " green  park") == "Green Park"
    assert check_boarding_stop(STOPS, "MG ROAD") == "MG Road"
    assert check_boarding_stop([], None) is None
    assert check_boarding_stop([], " Gate 2 ") == "Gate 2"
    # Blank is accepted (an older app may send none); the portal screens ask for one.
    assert check_boarding_stop(STOPS, None) is None
    assert check_boarding_stop(STOPS, "  ") is None
    with pytest.raises(AppError, match="Green Park, MG Road"):
        check_boarding_stop(STOPS, "Somewhere")


def test_only_a_real_seat_count_caps_a_route():
    assert usable_seats(40) == 40
    assert usable_seats("66666666666666") is None
    assert usable_seats(0) is None
    assert usable_seats("abc") is None


@pytest.mark.parametrize("name", ["2025-26", "2025-2026", "Session 2025/26", "1999-00"])
def test_a_session_is_named_by_its_years(name):
    assert session_name_problem(name) is None


@pytest.mark.parametrize("name", ["20335-5003", "2025-27", "abcd", "2025"])
def test_a_garbage_session_name_is_refused(name):
    assert session_name_problem(name)


@pytest.mark.parametrize("name", ["Class 5", "LKG", "XI Science", "1", "Grade 10 (A)"])
def test_class_names(name):
    assert class_name_problem(name) is None


@pytest.mark.parametrize("name", ["@#$", "test", "<script>", "x" * 65])
def test_garbage_class_names(name):
    assert class_name_problem(name)
