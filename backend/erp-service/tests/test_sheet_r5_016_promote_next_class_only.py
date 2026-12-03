"""Principal TEST 2 BUG-016: Promote Students moves a class one step up, or keeps it.

The API took any target section, so Class 1 could be "promoted" straight into
Class 7 (or down a class). The target is now the next class in the school's
ladder (Nursery, LKG, UKG, 1 ... 12) or the same class again (held back); the
highest class can only repeat.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import enrollments  # noqa: E402
from app.promotion_rules import class_rung, promotion_problem  # noqa: E402

LADDER = [("Nursery", 0), ("LKG", 0), ("UKG", 0)] + [(f"Class {n}", 0) for n in range(1, 13)]


def test_rungs_follow_teaching_order() -> None:
    order = sorted(LADDER, key=lambda c: class_rung(*c))
    assert [n for n, _ in order][:5] == ["Nursery", "LKG", "UKG", "Class 1", "Class 2"]
    assert class_rung("Class 10", 3) > class_rung("Class 9", 9)


@pytest.mark.parametrize("to", ["Class 2", "Class 1"])
def test_next_class_or_the_same_class_is_allowed(to: str) -> None:
    assert promotion_problem("Class 1", 0, to, 0, LADDER) is None


def test_skipping_classes_is_refused() -> None:
    problem = promotion_problem("Class 1", 0, "Class 7", 0, LADDER)
    assert problem and "Class 2" in problem and "skips" in problem


def test_moving_down_is_refused() -> None:
    problem = promotion_problem("Class 5", 0, "Class 4", 0, LADDER)
    assert problem and "move down" in problem


def test_pre_primary_steps_in_order() -> None:
    assert promotion_problem("UKG", 0, "Class 1", 0, LADDER) is None
    assert promotion_problem("Nursery", 0, "LKG", 0, LADDER) is None
    assert promotion_problem("Nursery", 0, "UKG", 0, LADDER)


def test_either_stream_of_the_next_grade() -> None:
    ladder = LADDER + [("11 Science", 0), ("11 Commerce", 0)]
    assert promotion_problem("Class 10", 0, "11 Commerce", 0, ladder) is None


def test_the_highest_class_can_only_repeat() -> None:
    assert promotion_problem("Class 12", 0, "Class 12", 0, LADDER) is None
    problem = promotion_problem("Class 12", 0, "Class 11", 0, LADDER)
    assert problem and "highest class" in problem


# --- through the route --------------------------------------------------------
TO_YEAR, FROM_CLASS, TO_CLASS, SECTION = (uuid.uuid4() for _ in range(4))


class _Past(Exception):
    """Raised once the handler is past the class-step check."""


class _Db:
    def __init__(self, from_name: str, to_name: str) -> None:
        self.names = {FROM_CLASS: from_name, TO_CLASS: to_name}
        self.calls = 0

    async def execute(self, *_a, **_k):
        self.calls += 1
        if self.calls == 1:  # the target session
            year = types.SimpleNamespace(id=TO_YEAR, name="2026-27")
            return types.SimpleNamespace(scalar_one_or_none=lambda: year)
        if self.calls == 2:  # the target section
            sec = types.SimpleNamespace(id=SECTION, class_id=TO_CLASS, stream_id=None)
            return types.SimpleNamespace(scalar_one_or_none=lambda: sec)
        if self.calls == 3:  # the cohort
            row = types.SimpleNamespace(student_id=uuid.uuid4(), class_id=FROM_CLASS)
            return types.SimpleNamespace(scalars=lambda: [row])
        if self.calls == 4:  # the school's classes
            rows = [(FROM_CLASS, self.names[FROM_CLASS], 0), (TO_CLASS, self.names[TO_CLASS], 0)]
            rows += [(uuid.uuid4(), n, lv) for n, lv in LADDER]
            return types.SimpleNamespace(all=lambda: rows)
        raise _Past

    async def scalar(self, *_a, **_k):
        return TO_YEAR


def _promote(from_name: str, to_name: str) -> None:
    plan = enrollments.PromotionPlan(
        from_academic_year_id=str(uuid.uuid4()), to_academic_year_id=str(TO_YEAR), to_section_id=str(SECTION)
    )
    asyncio.run(enrollments.promote(plan, types.SimpleNamespace(), _Db(from_name, to_name)))


def test_sheet_r5_016_api_refuses_class_1_into_class_7() -> None:
    with pytest.raises(AppError, match="skips a class"):
        _promote("Class 1", "Class 7")


@pytest.mark.parametrize("to", ["Class 2", "Class 1"])
def test_sheet_r5_016_api_takes_the_next_class_or_a_repeat(to: str) -> None:
    with pytest.raises(_Past):
        _promote("Class 1", to)
