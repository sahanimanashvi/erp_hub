"""When a scheduled report runs (Principal BUG-186, BUG-204).

A schedule used to say only "weekly": it first ran seven days after it was
made, at whatever minute that was, and each later run seven days after the
runner happened to pick the last one up. Now the school picks the time of day,
the weekday for a weekly report and the day of the month for a monthly one.
The choice lives in ``next_run_at`` itself: each run moves it on by whole
intervals from where it was, so 08:00 on Mondays stays 08:00 on Mondays.

Times are the school's wall clock (India), stored in UTC.
"""

from __future__ import annotations

import calendar
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

SCHOOL_TZ = ZoneInfo("Asia/Kolkata")
DEFAULT_TIME = "08:00"


def _hm(at_time: str | None) -> tuple[int, int]:
    h, _, m = (at_time or DEFAULT_TIME).partition(":")
    return int(h), int(m or 0)


def _add_month(d: datetime, day: int) -> datetime:
    y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
    return d.replace(year=y, month=m, day=min(day, calendar.monthrange(y, m)[1]))


def first_run(frequency: str, *, at_time: str | None, weekday: int | None, month_day: int | None,
              now: datetime | None = None) -> datetime:
    """The first run on or after now: today or later at ``at_time`` (daily), the
    next ``weekday`` (0 = Monday), or the next ``month_day`` (1-28)."""
    now_local = (now or datetime.now(timezone.utc)).astimezone(SCHOOL_TZ)
    h, m = _hm(at_time)
    cand = now_local.replace(hour=h, minute=m, second=0, microsecond=0)
    if frequency == "weekly":
        wd = 0 if weekday is None else weekday
        cand += timedelta(days=(wd - cand.weekday()) % 7)
        if cand <= now_local:
            cand += timedelta(days=7)
    elif frequency == "monthly":
        day = month_day or 1
        cand = cand.replace(day=min(day, calendar.monthrange(cand.year, cand.month)[1]))
        if cand <= now_local:
            cand = _add_month(cand, day)
    elif cand <= now_local:
        cand += timedelta(days=1)
    return cand.astimezone(timezone.utc)


def advance(frequency: str, anchor: datetime | None, *, now: datetime) -> datetime:
    """The next run strictly after ``now``, keeping ``anchor``'s time of day,
    weekday or day of month. A missed window is skipped, not replayed."""
    if anchor is None:
        return first_run(frequency, at_time=None, weekday=None, month_day=None, now=now)
    local = anchor.astimezone(SCHOOL_TZ)
    day = local.day
    while local.astimezone(timezone.utc) <= now:
        if frequency == "monthly":
            local = _add_month(local, day)
        else:
            local += timedelta(days=1 if frequency == "daily" else 7)
    return local.astimezone(timezone.utc)
