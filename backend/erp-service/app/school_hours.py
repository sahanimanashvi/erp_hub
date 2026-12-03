"""The school day: when it starts and when it ends.

Some rules are about the school's hours rather than its dates. A parent-teacher
meeting is held while the school is open (Teacher BUG-014), and leave for today
can only be asked for while today's school day is still running: once the day
is over, "today" is already history (Teacher BUG-016, Parent BUG-05).

Where the hours come from, first that is set wins:

1. The school profile: Setup > School Profile & Branding > Default Class Timing,
   stored as ``classTiming`` ("08:30 AM - 02:30 PM") in the ``general`` school
   setting. It is the one place a principal states the school day, and the
   profile rules (setting_rules.profile_problem) already make it a start and an
   end in that order.
2. The timetable: the first period's start and the last period's end across
   the school's ``timetable_slots``, for a school that has built its timetable
   but never filled in the profile timing.
3. 08:30 to 14:30, the default the School Profile form itself shows for Default
   Class Timing. With nothing configured this is what the principal is shown as
   the school day, so it is the day every rule here keeps too.

All times are wall clock on the school's clock (app.school_clock), never the
server's UTC.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import SchoolSetting, TimetableSlot
from app.setting_rules import _TIMING

#: The School Profile form's own Default Class Timing (setup/general/page.tsx).
DEFAULT_START = time(8, 30)
DEFAULT_END = time(14, 30)


@dataclass(frozen=True)
class SchoolHours:
    start: time
    end: time
    #: "profile", "timetable" or "default": where these hours were read from.
    source: str


def _clock(h: str, m: str, ap: str) -> time:
    return time(int(h) % 12 + (12 if ap.upper() == "PM" else 0), int(m))


def parse_class_timing(text: object) -> tuple[time, time] | None:
    """"08:30 AM - 02:30 PM" as (08:30, 14:30), or None when it is not one."""
    m = _TIMING.fullmatch(" ".join(str(text or "").split()))
    if not m:
        return None
    start = _clock(m.group(1), m.group(2), m.group(3))
    end = _clock(m.group(4), m.group(5), m.group(6))
    return (start, end) if end > start else None


def hours_from(
    general: dict | None, span: tuple[time | None, time | None] | None = None,
) -> SchoolHours:
    """The school's hours from what it has configured (see the module doc)."""
    timing = parse_class_timing((general or {}).get("classTiming"))
    if timing:
        return SchoolHours(timing[0], timing[1], "profile")
    first, last = span or (None, None)
    if first is not None and last is not None and last > first:
        return SchoolHours(first, last, "timetable")
    return SchoolHours(DEFAULT_START, DEFAULT_END, "default")


async def school_hours(db: AsyncSession) -> SchoolHours:
    """This school's hours. The session is the tenant one, so both reads are
    already narrowed to the caller's school."""
    general = (await db.execute(
        select(SchoolSetting.value).where(SchoolSetting.key == "general").limit(1)
    )).scalar_one_or_none()
    span = (await db.execute(
        select(func.min(TimetableSlot.start_time), func.max(TimetableSlot.end_time))
    )).first()
    return hours_from(general if isinstance(general, dict) else None, tuple(span) if span else None)


def fmt(t: time) -> str:
    """09:05 as "9:05 AM"."""
    return f"{(t.hour + 11) % 12 + 1}:{t.minute:02d} {'PM' if t.hour >= 12 else 'AM'}"


def span_text(hours: SchoolHours) -> str:
    return f"{fmt(hours.start)} to {fmt(hours.end)}"


def meeting_hours_problem(start: datetime, minutes: int, hours: SchoolHours) -> str | None:
    """Why a meeting starting at ``start`` (school wall clock) for ``minutes``
    is outside school hours, or None (Teacher BUG-014)."""
    day_start = datetime.combine(start.date(), hours.start, tzinfo=start.tzinfo)
    day_end = datetime.combine(start.date(), hours.end, tzinfo=start.tzinfo)
    if start < day_start or start + timedelta(minutes=minutes or 0) > day_end:
        return (f"Meetings are held during school hours, {span_text(hours)}. "
                f"Choose a time from {fmt(hours.start)} that ends by {fmt(hours.end)}.")
    return None


def first_day_problem(
    first: date, now: datetime, hours: SchoolHours, *, what: str = "Leave",
) -> str | None:
    """Why something starting on ``first`` cannot be asked for now, or None.

    ``now`` is the school's clock. Not before today; and today only while
    today's school day is still running (Teacher BUG-016, Parent BUG-04/05)."""
    today = now.date()
    if first < today:
        return f"{what} cannot start on a past date. Pick today or a later date."
    if first == today and now.time() >= hours.end:
        return (f"The school day ended at {fmt(hours.end)}, so {what.lower()} can no longer "
                "start today. Pick tomorrow or a later date.")
    return None
