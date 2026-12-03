"""Principal BUG-292 to BUG-299: the school profile is held by the API."""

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

from app.setting_rules import check, profile_problem  # noqa: E402

GOOD = {"schoolName": "Green Valley School", "board": "CBSE", "address": "12 MG Road", "city": "Lucknow",
        "state": "Uttar Pradesh", "country": "India", "phone": "9876543210", "email": "office@gvs.edu.in",
        "schoolCode": "12345", "regNo": "UP/2009/1234", "principalName": "Asha Rao", "website": "www.gvs.edu.in",
        "passingMarks": "33", "classTiming": "08:30 AM - 02:30 PM"}


def test_a_complete_profile_saves():
    assert profile_problem(GOOD) is None


def test_a_first_save_asks_for_the_required_fields():
    assert "required" in profile_problem({"schoolName": "Green Valley School", "country": "India"})


@pytest.mark.parametrize(("k", "bad"), [
    ("email", "office@"), ("phone", "98765abc10"), ("phone", "123456789012345"), ("schoolCode", "D"), ("schoolCode", "DPS@1"),
    ("regNo", "someone@gmail.com"), ("principalName", "Asha 123"), ("website", "not a site"),
    ("state", "Atlantis"), ("passingMarks", "150"), ("classTiming", "02:30 PM - 08:30 AM"), ("classTiming", "morning"),
])
def test_bad_values_are_refused(k, bad):
    assert profile_problem({**GOOD, k: bad})


@pytest.mark.parametrize(("typed", "stored"), [("UP", "Uttar Pradesh"), ("u.p.", "Uttar Pradesh"), ("uttar  pradesh", "Uttar Pradesh"),
                                             ("J&K", "Jammu and Kashmir"), ("NCT of Delhi", "Delhi"), ("Orissa", "Odisha"),
                                             ("Andaman & Nicobar Islands", "Andaman and Nicobar Islands")])
def test_a_state_is_matched_leniently_and_stored_as_listed(typed, stored):
    doc = {**GOOD, "state": typed, "city": ""}
    doc["city"] = "Some Town"
    check("general", doc)
    assert doc["state"] == stored


def test_a_city_of_another_state_is_refused():
    assert profile_problem({**GOOD, "city": "New Delhi"}) == "New Delhi is in Delhi, not Uttar Pradesh."
    assert profile_problem({**GOOD, "city": "Some Village"}) is None  # unknown cities are taken as typed


def test_an_edit_is_checked_whole():
    """Round 2 (BUG-293, BUG-297): a profile saved before the rules is no longer
    let through on the fields nobody touched; a logo-only save still is."""
    old = {**GOOD, "board": "", "schoolCode": "#1", "email": ""}  # saved before these rules
    assert profile_problem({**old, "phone": "9123456780"}, before=old) == "Affiliation board is required."
    assert profile_problem({**old, "logoUrl": "data:image/png;base64,AA"}, before=old) is None
    fixed = {**old, "board": "CBSE", "email": "office@gvs.edu.in"}
    assert profile_problem(fixed, before=old) is not None  # "#1" is still no school code
    for code in ("DPS01", "DPS-0421", "12345"):
        assert profile_problem({**fixed, "schoolCode": code}, before=old) is None
    for code in ("DPS", "KVS", "DPSRKP"):
        assert profile_problem({**fixed, "schoolCode": code}, before=old) is not None
