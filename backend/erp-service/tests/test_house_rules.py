"""Principal BUG-303 to BUG-305: a house has its own name and colour, a master
from the staff roll, and counts within reach."""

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

from app.api.routes.setup import check_house  # noqa: E402

OTHERS = [SimpleNamespace(name="Satpura", color="red"), SimpleNamespace(name="Vindhya", color="blue")]
STAFF = ["Asha Rao", "Sunil Kapoor"]


def _new(**kw):
    base = {"name": "Aravali", "color": "green", "master": "Asha Rao", "members": 10, "points": 0}
    base.update(kw)
    return base


def test_a_new_house_saves():
    check_house(_new(), OTHERS, staff_names=STAFF, students=100)


@pytest.mark.parametrize("kw", [{"color": "Red"}, {"name": " satpura "}, {"master": "Mr. Nobody"}, {"points": 2_000_000}, {"members": 101}])
def test_clashes_and_out_of_range_are_refused(kw):
    with pytest.raises(AppError):
        check_house(_new(**kw), OTHERS, staff_names=STAFF, students=100)


def test_members_are_counted_from_the_students_placed_in_a_house():
    """BUG-309, BUG-310: no typed counts; boys, girls and levels from the students."""
    from app.house_members import level_band, tally

    st = lambda g: SimpleNamespace(gender=g)  # noqa: E731
    t = tally([("h1", st("Male"), 3), ("h1", st("F"), 7), ("h1", st(None), 11), ("h2", st("female"), 0)])
    assert t["h1"] == {"members": 3, "male": 1, "female": 1, "junior": 1, "middle": 1, "senior": 1}
    assert t["h2"]["members"] == 1 and t["h2"]["junior"] == 1
    assert [level_band(x) for x in (0, 5, 6, 8, 9, 12)] == ["junior", "junior", "middle", "middle", "senior", "senior"]


def test_a_student_without_a_current_enrollment_is_named_not_enrolled():
    """A house picker never opens an enrollment; it says who was left out."""
    from app.api.routes.setup import house_members_message

    assert house_members_message("Satpura", 3, 0, []) == "3 added to Satpura, 0 taken out."
    m = house_members_message("Satpura", 2, 1, ["Asha Rao"])
    assert m.endswith("Asha Rao isn't enrolled in the current session; enrol them first.")
    assert "aren't enrolled" in house_members_message("Satpura", 0, 0, ["A", "B"])


def test_an_old_house_takes_a_points_award():
    stored = SimpleNamespace(name="Nilgiri", color="red", master="Typed Name", members=500, points=10)
    check_house({"points": 60}, OTHERS, stored=stored, staff_names=STAFF, students=100)
    check_house({"name": "Nilgiri", "color": "red", "master": "Typed Name", "members": 500, "points": 10}, OTHERS, stored=stored,
                staff_names=STAFF, students=100)
