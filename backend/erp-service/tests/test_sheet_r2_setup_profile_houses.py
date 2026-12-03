"""Principal Setup, round 2 (the re-test failed): School Profile & Branding
(BUG-292, 293, 294, 296, 297, 300) and Houses (BUG-305, 306, 310, 311), as the
API holds them."""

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

from app import house_members  # noqa: E402
from app.api.routes.setup import (  # noqa: E402
    auto_assign_message,
    check_house,
    check_house_classes,
    house_hex,
    house_members_message,
)
from app.setting_rules import check, profile_complete, profile_problem  # noqa: E402

GOOD = {"schoolName": "Green Valley School", "schoolCode": "GVS01", "board": "CBSE", "address": "12 MG Road",
        "city": "Lucknow", "state": "Uttar Pradesh", "country": "India", "phone": "9876543210",
        "email": "office@gvs.edu.in", "principalName": "Asha Rao", "regNo": "", "website": ""}


# ---- BUG-292: a city of another state, on any save --------------------------
def test_new_delhi_is_not_in_uttar_pradesh_even_on_an_old_profile():
    old = {**GOOD, "city": "New Delhi"}  # saved before the rule
    assert profile_problem({**old, "address": "14 Park Street"}, before=old) == "New Delhi is in Delhi, not Uttar Pradesh."
    assert profile_problem({**GOOD, "city": "new delhi", "state": "Delhi"}) is None


def test_other_city_is_typed_carefully():
    assert profile_problem({**GOOD, "city": "Malihabad"}) is None  # a town the list does not carry
    assert profile_problem({**GOOD, "city": "Bihar"}) == "Bihar is a state, not a city of Uttar Pradesh."
    assert profile_problem({**GOOD, "city": "12345"}) == "The city takes letters only."
    doc = {**GOOD, "city": "lucknow", "state": "up"}
    check("general", doc)
    assert (doc["city"], doc["state"]) == ("Lucknow", "Uttar Pradesh")


# ---- BUG-293 / BUG-296: required on every profile save ------------------------
@pytest.mark.parametrize("k", ["schoolName", "schoolCode", "board", "address", "city", "state", "phone", "email", "principalName"])
def test_every_required_field_is_required_on_an_edit_too(k):
    old = dict(GOOD)
    assert "required" in profile_problem({**old, k: "", "address": "New Address 1" if k != "address" else ""}, before=old)


def test_an_old_profile_with_empty_fields_is_not_let_through():
    old = {**GOOD, "email": "", "phone": "", "address": "", "schoolCode": "", "principalName": ""}
    assert profile_problem({**old, "board": "ICSE"}, before=old) == "School code is required."


def test_a_logo_only_save_is_not_a_profile_save():
    old = {**GOOD, "email": ""}
    assert profile_problem({**old, "logoUrl": "data:image/png;base64,AA", "logoName": "logo.png"}, before=old) is None


@pytest.mark.parametrize("bad", ["office", "office@", "office@school", "a b@school.in", "office@school.c"])
def test_the_email_has_a_real_shape(bad):
    assert profile_problem({**GOOD, "email": bad}) == "Enter a valid contact email, like office@school.edu.in."


# ---- BUG-294: done means the same rules -----------------------------------------
def test_a_name_and_a_country_are_not_a_profile():
    assert profile_complete({"schoolName": "Green Valley School", "country": "India"})[0] is False
    assert profile_complete(GOOD) == (True, None)
    done, why = profile_complete({**GOOD, "city": "New Delhi"})
    assert done is False and why == "New Delhi is in Delhi, not Uttar Pradesh."


# ---- BUG-297: the school code and the phone -------------------------------------
@pytest.mark.parametrize("code", ["DPS", "KVS", "DPSRKP", "D1", "DPS@01", "DPS--01", "ABCDEFGHIJ1234567"])
def test_a_school_code_has_a_format(code):
    assert "school code" in (profile_problem({**GOOD, "schoolCode": code}) or "")


@pytest.mark.parametrize("code", ["DPS01", "12345", "DPS-0421", "KV/1023"])
def test_a_real_school_code_saves(code):
    assert profile_problem({**GOOD, "schoolCode": code}) is None


def test_a_school_code_is_kept_upper_case():
    doc = {**GOOD, "schoolCode": "dps01"}
    check("general", doc)
    assert doc["schoolCode"] == "DPS01"


@pytest.mark.parametrize("bad", ["98765432101", "987654321", "98765abc10", "9876#54321", "0987654321", "98765432101234"])
def test_the_phone_is_exactly_ten_digits(bad):
    with pytest.raises(AppError):
        check("general", {**GOOD, "phone": bad})


@pytest.mark.parametrize(("typed", "kept"), [("+91 98765 43210", "9876543210"), ("098765-43210", "9876543210"), ("9876543210", "9876543210")])
def test_a_country_code_and_spaces_are_dropped(typed, kept):
    doc = {**GOOD, "phone": typed}
    check("general", doc)
    assert doc["phone"] == kept


# ---- BUG-300: the currency follows the country ----------------------------------
def test_the_currency_follows_the_country():
    doc = {**GOOD, "currency": "US Dollar ($)"}
    check("general", doc)
    assert doc["currency"] == "Indian Rupee (₹)"
    uae = {**GOOD, "country": "United Arab Emirates", "state": "Dubai", "city": "Dubai", "phone": "+971501234567"}
    check("general", uae)
    assert uae["currency"] == "UAE Dirham (د.إ)"


# ---- BUG-305: one colour per house ----------------------------------------------
OTHERS = [SimpleNamespace(name="Satpura", color="blue"), SimpleNamespace(name="Vindhya", color="#A1B2C3")]


@pytest.mark.parametrize("color", ["blue", "BLUE", "#3b82f6", "#3B82F6", "#a1b2c3", "#A1B2C3"])
def test_a_colour_another_house_has_is_refused(color):
    with pytest.raises(AppError, match="A house with this colour already exists"):
        check_house({"name": "Aravali", "color": color, "master": "Asha Rao"}, OTHERS, staff_names=["Asha Rao"])


def test_a_new_colour_saves():
    check_house({"name": "Aravali", "color": "#10b982", "master": "Asha Rao"}, OTHERS, staff_names=["Asha Rao"])
    assert house_hex("green") == "#10b981" and house_hex("#ABC") == "#aabbcc"


# ---- BUG-306: the classes a house takes ---------------------------------------------
def test_a_house_takes_the_classes_chosen():
    known = {"class 6": "Class 6", "class 7": "Class 7"}
    assert check_house_classes([" class  6", "Class 7", "CLASS 6"], known) == ["Class 6", "Class 7"]
    with pytest.raises(AppError):
        check_house_classes(["Class 13"], known)
    assert house_members.takes_class([], "Class 9") is True  # no list: every class
    assert house_members.takes_class(["Class 6"], "class 6") is True
    assert house_members.takes_class(["Class 6"], "Class 7") is False
    doc = house_members.with_house_classes({"h2": ["Class 1"]}, "h1", ["Class 6", "Class 6 "])
    assert doc == {"h2": ["Class 1"], "h1": ["Class 6"]}
    assert house_members.with_house_classes(doc, "h1", []) == {"h2": ["Class 1"]}


def test_a_student_of_a_class_the_house_does_not_take_is_named():
    m = house_members_message("Satpura", 2, 0, [], ["Asha Rao"])
    assert m.endswith("Asha Rao is in a class Satpura does not take.")


# ---- BUG-310 / BUG-311: members from students, the breakdown from their classes ------
@pytest.mark.parametrize(("name", "level", "n"), [
    ("Class 9", 12, 9), ("Grade 10", 1, 10), ("Class IX", 0, 9), ("VI", 0, 6), ("Nursery", 1, 0), ("UKG", 3, 0),
    ("1st Standard", 0, 1), ("Senior Batch", 11, 11),
])
def test_the_class_is_read_from_its_name_not_its_sequence(name, level, n):
    assert house_members.class_number(name, level) == n


def test_auto_assign_keeps_sections_and_houses_even():
    order = {"a": 0, "b": 1, "c": 2}
    total, sec = {"a": 5, "b": 5, "c": 4}, {"a": 1, "b": 0, "c": 1}
    assert house_members.pick_house(["a", "b", "c"], sec, total, order) == "b"  # fewest of the section first
    assert house_members.pick_house(["a", "c"], {}, total, order) == "c"  # then fewest overall
    assert house_members.pick_house(["a", "b"], {}, {}, order) == "a"  # then the first made


def test_auto_assign_says_what_it_did():
    assert auto_assign_message({"a": 3, "b": 2}, {"a": "Red", "b": "Blue"}, []) == "5 students placed: Blue 2, Red 3."
    assert auto_assign_message({}, {}, []) == "Every enrolled student is already in a house."
    assert auto_assign_message({}, {}, ["Class 11"]).endswith("No house takes Class 11: give a house those classes.")
