"""OC-049 — a slot that has already gone by is refused, on the school's clock.

The server runs on UTC; `class_date` and `end_time` are Date and Time columns,
holding what a teacher typed into a form — wall clock, no zone. Comparing the
second against a naive `datetime.now()` compared the school's morning with the
server's, so in India every slot read five and a half hours earlier than it was:
a class today 09:00–09:30, booked at 12:20 pm IST, counted as half an hour in
the future and saved, and its students and guardians were notified about a
lesson that had already finished. A date *yesterday* was still refused, which is
why the gap only showed on step 3 of the case.

These pin the comparison itself — `_assert_not_past` and the `school_clock`
helpers behind it — with the clock frozen on both sides, so they fail in UTC
exactly as production did rather than depending on when they are run.
"""

from __future__ import annotations

import os
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import school_clock  # noqa: E402
from app.api.routes import online_classes  # noqa: E402
from skolar_common.exceptions import ValidationError  # noqa: E402

IST = ZoneInfo("Asia/Kolkata")
TODAY = date(2026, 10, 27)

# 12:20 pm in the school's day — the moment the tester booked. On the server's
# UTC clock this same instant is 06:50, which is what made 09:30 look ahead.
NOON_IST = datetime(2026, 10, 27, 12, 20, tzinfo=IST)


@pytest.fixture
def at_1220_ist(monkeypatch):
    """Freeze the school's clock at 12:20 pm IST for the module under test."""
    monkeypatch.setattr(school_clock, "school_now", lambda: NOON_IST)
    monkeypatch.setattr(online_classes, "school_now", lambda: NOON_IST)


def test_oc_049_a_slot_earlier_today_is_refused(at_1220_ist):
    # The exact booking from the case: today, 09:00–09:30, at 12:20 pm.
    with pytest.raises(ValidationError) as e:
        online_classes._assert_not_past(TODAY, time(9, 30))
    assert "already passed" in str(e.value)


def test_oc_049_yesterday_is_still_refused(at_1220_ist):
    with pytest.raises(ValidationError):
        online_classes._assert_not_past(TODAY - timedelta(days=1), time(14, 40))


def test_oc_049_a_slot_later_today_is_allowed(at_1220_ist):
    online_classes._assert_not_past(TODAY, time(14, 0))


def test_oc_049_a_class_under_way_can_still_be_saved(at_1220_ist):
    """Compared on the END: a teacher fixing the title mid-lesson is ordinary."""
    online_classes._assert_not_past(TODAY, time(12, 50))


def test_oc_049_the_utc_window_that_let_it_through(at_1220_ist):
    """The regression itself.

    Between 00:00 and 05:30 UTC — 05:30 to 11:00 in the school's morning — the
    old naive comparison judged a slot against a clock still on yesterday's
    date. Every slot in that window was accepted; now none is.
    """
    naive_now = NOON_IST.astimezone(ZoneInfo("UTC")).replace(tzinfo=None)  # 06:50
    slipped_through = datetime.combine(TODAY, time(9, 30)) > naive_now
    assert slipped_through, "the old comparison is what this test is about"
    with pytest.raises(ValidationError):
        online_classes._assert_not_past(TODAY, time(9, 30))


def test_oc_049_nothing_to_compare_is_not_a_refusal(at_1220_ist):
    online_classes._assert_not_past(None, time(9, 30))
    online_classes._assert_not_past(TODAY, None)


def test_oc_049_a_typed_slot_is_read_as_the_schools_wall_clock():
    when = school_clock.on_school_clock(TODAY, time(9, 30))
    assert when.utcoffset() == timedelta(hours=5, minutes=30)
    assert (when.hour, when.minute) == (9, 30)
    # Same instant, named in UTC: 04:00 — which is the whole point.
    assert when.astimezone(ZoneInfo("UTC")).hour == 4


def test_oc_049_a_date_with_no_time_starts_at_midnight():
    assert school_clock.on_school_clock(TODAY).time() == time.min


def test_oc_049_a_mistyped_zone_falls_back_rather_than_failing(monkeypatch):
    class _Settings:
        school_timezone = "Not/AZone"

    monkeypatch.setattr(school_clock, "get_settings", lambda: _Settings())
    assert school_clock.school_tz() == IST
