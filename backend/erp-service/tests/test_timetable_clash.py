"""A teacher cannot be in two rooms at once — and a period number cannot say so.

These pin down `_slot_clashes`, the rule both the clash guard and the
auto-generator ask. The bug it replaces keyed on `period_no`, which is counted
per section: the same number is a different time in two sections that start at
a different hour or break for lunch after a different period. That got it wrong
in both directions, so both directions are tested here.
"""

from __future__ import annotations

import os
from datetime import time

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes.timetable import _slot_clashes  # noqa: E402


def test_same_time_different_period_numbers_is_a_clash():
    """The case the old code let through.

    Section A broke for lunch after period 3 and section B after period 4, so
    09:30 is period 5 in one and period 4 in the other. One teacher, both
    rooms, same minute — and the numbers never matched, so nothing objected.
    """
    assert _slot_clashes(
        (time(9, 30), time(10, 15), 5),
        (time(9, 30), time(10, 15), 4),
    )


def test_same_period_number_different_times_is_not_a_clash():
    """The case the old code refused for no reason.

    Section A's day starts at 08:00 and section B's at 09:00, so their period 3
    is an hour apart. The office was told "teacher clash" and could not book a
    period that was free.
    """
    assert not _slot_clashes(
        (time(9, 30), time(10, 15), 3),
        (time(10, 30), time(11, 15), 3),
    )


def test_partial_overlap_is_a_clash():
    """Periods of different lengths need not line up to collide."""
    assert _slot_clashes(
        (time(9, 0), time(9, 45), 2),
        (time(9, 30), time(10, 30), 7),
    )


def test_back_to_back_periods_do_not_clash():
    """A period ending exactly when the next begins is a walk down the corridor,
    not a double-booking. An inclusive comparison here would flag every
    consecutive pair in the school."""
    assert not _slot_clashes(
        (time(9, 0), time(9, 45), 1),
        (time(9, 45), time(10, 30), 2),
    )


def test_fully_contained_period_is_a_clash():
    assert _slot_clashes(
        (time(9, 0), time(11, 0), 1),
        (time(9, 30), time(10, 0), 4),
    )


def test_without_times_it_falls_back_to_the_period_number():
    """The Add Slot form leaves both time fields blank, so some rows carry no
    clock at all. The number is then the only handle there is — better than
    allowing everything."""
    assert _slot_clashes((None, None, 3), (None, None, 3))
    assert not _slot_clashes((None, None, 3), (None, None, 4))


def test_a_timed_slot_against_an_untimed_one_uses_the_number():
    """Half a comparison is not a comparison. With one side missing its clock
    there is nothing to overlap, so the number decides rather than the slot
    being waved through."""
    assert _slot_clashes((time(9, 30), time(10, 15), 3), (None, None, 3))
    assert not _slot_clashes((time(9, 30), time(10, 15), 3), (None, None, 6))


def test_a_half_filled_slot_still_compares():
    """A row with a start and no end, which the form also permits."""
    assert _slot_clashes((time(9, 30), None, 2), (time(11, 0), time(11, 45), 2))
    assert not _slot_clashes((time(9, 30), None, 2), (time(11, 0), time(11, 45), 5))
