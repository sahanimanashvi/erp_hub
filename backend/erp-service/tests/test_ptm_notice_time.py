"""OC-141 — a meeting notice tells the family the school's time, not UTC.

`ptm_meetings.scheduled_at` is stored in UTC. The portals convert it for
display, so the page read "28 Oct 2026, 04:30 pm" while the bell notice sent to
the same parent and pupil read "Wed 28 Oct, 11:00 AM" — the UTC face of the
same moment, five and a half hours out. A parent reading the notice turns up
for a meeting that is not happening.
"""

from __future__ import annotations

import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app.api.routes.ptm import _when  # noqa: E402
from app.settings import get_settings  # noqa: E402

IST = timezone(timedelta(hours=5, minutes=30))


@pytest.fixture(autouse=True)
def _default_zone(monkeypatch):
    monkeypatch.delenv("SCHOOL_TIMEZONE", raising=False)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_oc_141_the_notice_reads_the_school_clock_not_utc():
    # The meeting the tester booked: 4:30 pm India time on 28 Oct 2026.
    booked = datetime(2026, 10, 28, 16, 30, tzinfo=IST)
    assert _when(booked.astimezone(timezone.utc)) == "Wed 28 Oct, 4:30 PM"


def test_oc_141_a_naive_timestamp_is_read_as_utc():
    """Whatever a driver hands back, the stored value is UTC — never the
    server's local clock, which would move the notice with the machine."""
    assert _when(datetime(2026, 10, 28, 11, 0)) == "Wed 28 Oct, 4:30 PM"


def test_oc_141_a_date_that_rolls_over_rolls_with_it():
    """11:00 pm UTC is half past four the NEXT morning in India: the day in the
    notice has to move with the time, or the family is told the wrong date."""
    assert _when(datetime(2026, 10, 28, 23, 0, tzinfo=timezone.utc)) == "Thu 29 Oct, 4:30 AM"


def test_oc_141_an_unset_time_still_says_something():
    assert _when(None) == "Time to be confirmed"


def test_oc_141_the_zone_is_a_setting(monkeypatch):
    """A school that does not keep Indian time changes one setting, and both
    the notice and the page agree again."""
    monkeypatch.setenv("SCHOOL_TIMEZONE", "Asia/Dubai")  # UTC+4
    get_settings.cache_clear()
    assert _when(datetime(2026, 10, 28, 11, 0, tzinfo=timezone.utc)) == "Wed 28 Oct, 3:00 PM"
