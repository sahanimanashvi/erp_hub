"""Principal BUG-039 (round 3): State = Uttar Pradesh still saved with City = Delhi.

"Delhi" itself is refused since round 2 (BUG-292); a typed "Other" city that
carries another state's name, "South Delhi" or "Delhi NCR", still went through.
Now a state or union territory named in whole words inside the city is refused
unless it is the chosen one."""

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

from app.india_places import STATE_CITIES  # noqa: E402
from app.setting_rules import check, profile_field_problem, state_named_in  # noqa: E402

GOOD = {"schoolName": "Green Valley School", "schoolCode": "GVS01", "board": "CBSE", "address": "12 MG Road",
        "city": "Lucknow", "state": "Uttar Pradesh", "country": "India", "phone": "9876543210",
        "email": "office@gvs.edu.in", "principalName": "Asha Rao", "regNo": "", "website": ""}


@pytest.mark.parametrize("city", ["Delhi", "delhi", "New Delhi", "South Delhi", "Delhi NCR", "Old Delhi"])
def test_a_delhi_city_is_refused_under_uttar_pradesh(city):
    with pytest.raises(ValidationError):
        check("general", {**GOOD, "city": city}, GOOD)


def test_the_message_names_the_other_state():
    assert profile_field_problem({**GOOD, "city": "South Delhi"}) == ("city", "South Delhi names Delhi, not a town in Uttar Pradesh.")


@pytest.mark.parametrize("city", ["Sitapur", "Goalpara", "Noida"])
def test_a_town_of_the_state_still_saves(city):
    check("general", {**GOOD, "city": city}, GOOD)


def test_its_own_state_in_the_name_is_fine():
    assert profile_field_problem({**GOOD, "state": "Delhi", "city": "South Delhi"}) is None
    assert state_named_in("Bihar Sharif") == "Bihar"
    assert state_named_in("Goalpara") is None


def test_every_listed_city_still_saves_in_its_state():
    bad = [(s, c) for s, cs in STATE_CITIES.items() for c in cs if profile_field_problem({**GOOD, "state": s, "city": c})]
    assert bad == []
