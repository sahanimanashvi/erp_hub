"""Sheet round 10, BUG-68: the school's own pincode and map location in School
Profile, and the catchment map measuring distances from them.

Both are optional. The map location (latitude and longitude) is exact; without
it the school's saved pincode places it at that pincode's centre; without
either, what round 9 did (a pincode found in the address, else the city).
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

from skolar_common.exceptions import ValidationError  # noqa: E402

from app.api.routes.admission_analytics import school_point  # noqa: E402
from app.setting_rules import check, location_problem, profile_problem, school_location  # noqa: E402

GOOD = {"schoolName": "Green Valley School", "board": "CBSE", "address": "12 MG Road", "city": "Lucknow",
        "state": "Uttar Pradesh", "country": "India", "phone": "9876543210", "email": "office@gvs.edu.in",
        "schoolCode": "12345", "regNo": "UP/2009/1234", "principalName": "Asha Rao", "website": "www.gvs.edu.in",
        "passingMarks": "33", "classTiming": "08:30 AM - 02:30 PM"}


def test_both_fields_are_optional():
    assert profile_problem(GOOD) is None
    assert profile_problem({**GOOD, "pincode": "", "latitude": "", "longitude": ""}) is None


def test_a_good_pincode_and_location_save():
    assert profile_problem({**GOOD, "pincode": "226001", "latitude": "26.8467", "longitude": "80.9462"}) is None


@pytest.mark.parametrize(("patch", "field"), [
    ({"pincode": "22600"}, "pincode"),
    ({"pincode": "022600"}, "pincode"),
    ({"pincode": "2260a1"}, "pincode"),
    ({"latitude": "26.8"}, "longitude"),
    ({"longitude": "80.9"}, "latitude"),
    ({"latitude": "north", "longitude": "80.9"}, "latitude"),
    ({"latitude": "95", "longitude": "80.9"}, "latitude"),
    ({"latitude": "26.8", "longitude": "200"}, "longitude"),
    ({"latitude": "nan", "longitude": "80.9"}, "latitude"),
    # Swapped, or nowhere near India.
    ({"latitude": "80.9462", "longitude": "26.8467"}, "latitude"),
    ({"latitude": "51.5", "longitude": "-0.12"}, "latitude"),
])
def test_bad_values_are_refused(patch, field):
    found = location_problem({**GOOD, **patch})
    assert found and found[0] == field
    assert profile_problem({**GOOD, **patch})


def test_a_school_abroad_is_not_held_to_india():
    assert location_problem({**GOOD, "country": "United Kingdom", "latitude": "51.5", "longitude": "-0.12"}) is None


def test_checked_when_it_changes_only():
    # A stored profile is not refused for a location saved before the rule; changing it is checked.
    before = {**GOOD, "latitude": "95", "longitude": "80.9"}
    assert profile_problem({**before, "passingMarks": "40"}, before) is None
    assert profile_problem({**before, "latitude": "96"}, before)


def test_the_save_stores_numbers():
    value = {**GOOD, "pincode": " 226001 ", "latitude": " 26.84671234 ", "longitude": "80.9462"}
    check("general", value)
    assert value["pincode"] == "226001"
    assert value["latitude"] == 26.846712 and value["longitude"] == 80.9462
    with pytest.raises(ValidationError):
        check("general", {**GOOD, "latitude": "26.8"})


def test_school_location_reads_numbers_or_text():
    assert school_location({"latitude": 26.8, "longitude": 80.9}) == (26.8, 80.9)
    assert school_location({"latitude": "26.8", "longitude": "80.9"}) == (26.8, 80.9)
    assert school_location({"latitude": "26.8"}) is None
    assert school_location({"latitude": "", "longitude": ""}) is None
    assert school_location(None) is None


def test_the_map_uses_the_location_first():
    exact, pin, pin_from, key = school_point({"latitude": 26.8467, "longitude": 80.9462, "pincode": "226001"},
                                             "12 MG Road 226010", "Lucknow")
    assert exact == (26.8467, 80.9462)
    assert key is None  # nothing to look up
    assert (pin, pin_from) == ("226001", "profile")


def test_then_the_saved_pincode():
    assert school_point({"pincode": "226001"}, "12 MG Road 226010", "Lucknow") == (None, "226001", "profile", "pin:226001")


def test_with_nothing_saved_it_is_round_9():
    assert school_point({}, "12 MG Road 226010", "Lucknow") == (None, "226010", "address", "pin:226010")
    assert school_point(None, "12 MG Road", "Lucknow") == (None, "", None, "city:lucknow")
    assert school_point(None, None, None) == (None, "", None, None)
    # A half-typed location is not used.
    assert school_point({"latitude": "26.8"}, "12 MG Road", "Lucknow") == (None, "", None, "city:lucknow")
