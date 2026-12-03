"""A parent's screen-time settings for one tablet: pure rules, unit-tested.

Stored in tablets.settings as
    {daily_min, bed_on, bed_from, bed_to, paused, paused_until, bonus_date, bonus_min}
- daily_min: minutes a day, 0 = no limit. bed_from / bed_to: minutes after midnight.
- paused + paused_until (ISO time; null = until the parent resumes).
- bonus_min: extra minutes given for bonus_date only ("15 more minutes today").
Keys a parent never set are absent, so the tablet keeps its own value for them.

"Today" is India time: the tablets and their families are in India.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
MAX_BONUS = 120  # minutes a parent can add in one day


def today(now: datetime) -> date:
    return now.astimezone(IST).date()


def effective(s: dict, now: datetime) -> dict:
    """What the tablet and the parent see now: an expired pause is off, an old bonus is 0."""
    out = {k: s[k] for k in ("daily_min", "bed_on", "bed_from", "bed_to") if k in s}
    until = datetime.fromisoformat(s["paused_until"]) if s.get("paused_until") else None
    paused = bool(s.get("paused")) and (until is None or until > now)
    out["paused"] = paused
    out["paused_until"] = until.isoformat() if paused and until else None
    out["paused_until_ms"] = int(until.timestamp() * 1000) if paused and until else None
    out["bonus_min"] = s.get("bonus_min", 0) if s.get("bonus_date") == today(now).isoformat() else 0
    return out


def changed(s: dict, patch: dict) -> dict:
    """Merge a settings change (only the keys the parent sent)."""
    return {**s, **{k: v for k, v in patch.items() if v is not None}}


def paused(s: dict, minutes: int | None, now: datetime) -> dict:
    until = (now + timedelta(minutes=minutes)).astimezone(UTC).isoformat() if minutes else None
    return {**s, "paused": True, "paused_until": until}


def resumed(s: dict) -> dict:
    return {**s, "paused": False, "paused_until": None}


def bonus(s: dict, minutes: int, now: datetime) -> dict:
    day = today(now).isoformat()
    so_far = s.get("bonus_min", 0) if s.get("bonus_date") == day else 0
    return {**s, "bonus_date": day, "bonus_min": min(so_far + minutes, MAX_BONUS)}
