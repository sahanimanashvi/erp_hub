"""STU-064: the duplicate-roll message names the row the screen shows.

Two rows in one batch carried Roll 50 in Class 5-A. The clash was detected
correctly, but the message read "duplicate roll 50 in Class 5-A (row 0)" while
the rows table numbers from 1 - so it pointed at a row nobody could see. The
0-based `row_index` was being printed raw.

The screen shows `row_index + 1` in the rows table, on the Fix button and in the
Fix dialog's title, so the message has to say the same number.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import migration  # noqa: E402


@pytest.fixture(autouse=True)
def _sections_resolve(monkeypatch):
    """Every class/section in these rows exists; this case is about the message."""

    async def ok(_db, _class_name, _section_name, _year_id=None):
        return "section-id", None

    monkeypatch.setattr(migration, "_resolve_section", ok)


def _row(roll: str, adm: str = "QAD-001") -> dict:
    return {
        "admission_no": adm,
        "first_name": "QA",
        "class_name": "Class 5",
        "section_name": "A",
        "roll_no": roll,
        "gender": "Male",
        "date_of_birth": "2015-06-01",
        "father_name": "QA Parent",
        "father_phone": "9876500001",
    }


@pytest.mark.asyncio
async def test_the_clashing_row_is_named_as_the_screen_numbers_it():
    """The case's own batch: two rows, both Roll 50 in Class 5-A."""
    seen: dict = {}
    first = await migration._validate_row(None, _row("50", "QAD-001"), seen, 0)
    second = await migration._validate_row(None, _row("50", "QAD-002"), seen, 1)

    assert first == [], f"the first row is valid: {first}"
    assert second == ["duplicate roll 50 in Class 5-A (row 1)"]
    assert "(row 0)" not in second[0], "a 0-based index is leaking into the message"


@pytest.mark.asyncio
@pytest.mark.parametrize("index", [0, 1, 7, 42])
async def test_every_row_is_named_one_higher_than_its_index(index):
    seen: dict = {}
    await migration._validate_row(None, _row("50"), seen, index)
    errs = await migration._validate_row(None, _row("50", "QAD-002"), seen, index + 1)
    assert errs == [f"duplicate roll 50 in Class 5-A (row {index + 1})"]


@pytest.mark.asyncio
async def test_a_different_section_is_not_a_clash():
    """Roll 50 in 5-A and Roll 50 in 5-B are two different pupils."""
    seen: dict = {}
    await migration._validate_row(None, _row("50"), seen, 0)
    other = _row("50", "QAD-002") | {"section_name": "B"}
    assert await migration._validate_row(None, other, seen, 1) == []


@pytest.mark.asyncio
async def test_the_third_row_still_points_at_the_first():
    """The row remembered is the one that took the roll, not the last seen."""
    seen: dict = {}
    await migration._validate_row(None, _row("50"), seen, 0)
    await migration._validate_row(None, _row("50", "QAD-002"), seen, 1)
    third = await migration._validate_row(None, _row("50", "QAD-003"), seen, 2)
    assert third == ["duplicate roll 50 in Class 5-A (row 1)"]
