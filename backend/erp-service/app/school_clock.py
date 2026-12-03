"""The clock the school keeps.

The server runs on UTC and the database stores timestamps in UTC, but a school
day is wall clock: a class at 09:00 is 09:00 where the school is, and the date
and time a teacher types into a form are that clock's, not the server's. Any
comparison between the two has to be made in one of them, and mixing them is
quietly wrong by exactly the offset — five and a half hours in India, which is
enough to accept a class that finished this morning as if it were still to come
(OC-049), or to tell a family 11:00 am about a 4:30 pm meeting (OC-141).

So: everything stored stays UTC, and everything a person types or reads is this.

The zone is `school_timezone` in settings (default Asia/Kolkata). A mistyped one
falls back rather than costing a booking or a notice — a school with a typo in a
setting should see the wrong zone, not an error page.
"""

from __future__ import annotations

from datetime import datetime, time
from zoneinfo import ZoneInfo

from app.settings import get_settings

_FALLBACK = ZoneInfo("Asia/Kolkata")


def school_tz() -> ZoneInfo:
    """The school's zone, or Asia/Kolkata when the setting cannot be read."""
    try:
        return ZoneInfo(get_settings().school_timezone)
    except Exception:  # noqa: BLE001 — a mistyped zone must not cost a booking
        return _FALLBACK


def school_now() -> datetime:
    """Now, on the school's clock. Timezone-aware."""
    return datetime.now(school_tz())


def on_school_clock(day, when: time | None = None) -> datetime:
    """A typed date (and time) read as the school's wall clock, aware.

    `day` and `when` come from Date and Time columns — what somebody typed into
    a form — so they carry no zone of their own. Attaching the school's is what
    makes them comparable with `school_now()`.
    """
    return datetime.combine(day, when or time.min).replace(tzinfo=school_tz())


_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def day_text(d) -> str:
    """'26 Nov 2026': the one date format every portal shows, for text the server
    writes (notices, refusals). Raw '2026-11-26' read differently from the
    screens around it (sheet round 9, BUG-90)."""
    return f"{d.day:02d} {_MONTHS[d.month - 1]} {d.year}"
