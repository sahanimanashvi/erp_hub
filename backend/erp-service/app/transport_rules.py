"""What a transport route and a student's place on it must hold (Principal
BUG-253, BUG-255 to BUG-257).

The New Route form on Routes & Assignments took any text for every field, the
driver's phone included, and a student could be put on a route with no
boarding stop. On an edit only what changes is checked, so an old route keeps
taking edits.
"""

from __future__ import annotations

import re
from datetime import time

from skolar_common.exceptions import ValidationError

from app.record_rules import _BHARAT, _VEHICLE, SEATS_MAX, check_mobile, name_problem, norm_code

FARE_MAX = 100_000  # a month's bus fare, in rupees
_TIME = re.compile(r"([01][0-9]|2[0-3]):[0-5][0-9]")
_JUNK = {"test", "testing", "dummy", "demo", "sample", "abc", "abcd", "xyz", "xxx", "asdf", "qwerty", "na", "n/a", "nil", "none", "null"}


def _label(value, what: str, *, max_len: int) -> None:
    n = " ".join(str(value or "").split())
    if not n:
        raise ValidationError(f"{what} is required.")
    if len(n) > max_len:
        raise ValidationError(f"{what} can be at most {max_len} characters.")
    if not re.search(r"[A-Za-z0-9]", n) or n.lower() in _JUNK:
        raise ValidationError(f"Give the {what.lower()} a real name.")
    # Words, not "@@1", "x", "aaaa" or "sdfgh" (BUG-253): the record rules' name check.
    why = name_problem(n, what, max_len=max_len)
    if why:
        raise ValidationError(f"Give the {what.lower()} a real name, in words." if why.startswith("Enter a real") else why)


def _stop_key(s: dict) -> tuple[str, str]:
    return (" ".join(str(s.get("name") or "").split()).lower(), str(s.get("time") or ""))


def check_stops(stops: list[dict], stored: list | None = None) -> None:
    """Each stop has a name and, when timed, an HH:MM time; no stop twice. A stop
    already stored as it is (an edit that leaves it alone) is not re-judged."""
    kept = {_stop_key(s) for s in (stored or []) if isinstance(s, dict)}
    seen: set[str] = set()
    for s in stops:
        name = " ".join(str(s.get("name") or "").split())
        if _stop_key(s) not in kept:
            _label(name, "Stop name", max_len=80)
            t = s.get("time")
            if t not in (None, "") and not _TIME.fullmatch(str(t)[:5]):
                raise ValidationError(f"The time at {name} is not a time; use HH:MM, like 07:30.")
        # The drop-off time on the way home (BUG-353): HH:MM when given. Checked
        # on every save, since it is new and no stored stop holds a bad one.
        d = s.get("drop_time")
        if d not in (None, "") and not _TIME.fullmatch(str(d)):
            raise ValidationError(f"The drop-off time at {name} is not a time; use HH:MM, like 15:10.")
        if name.lower() in seen:
            raise ValidationError(f"{name} is on the route twice.")
        seen.add(name.lower())
    # The bus reaches its stops in order, so their times go forward (BUG-253).
    last: tuple[str, str] | None = None
    for s in stops:
        t = str(s.get("time") or "")[:5]
        if not _TIME.fullmatch(t):
            continue
        name = " ".join(str(s.get("name") or "").split())
        if last is not None and t <= last[1] and _stop_key(s) not in kept:
            raise ValidationError(f"The time at {name} ({t}) is not after the time at {last[0]} ({last[1]}); "
                                  "stops are listed in the order the bus reaches them.")
        last = (name, t)


def drop_time_warnings(stops: list[dict] | None, day_end: time, day_end_text: str, *, default_day: bool = False) -> list[str]:
    """What to say about drop-off times that are not after the school day ends.

    The bus takes children home after school, so a drop-off at or before the end
    of the day is usually a slip (07:30 typed for 15:30). It is not refused: a
    half day, or a route that runs for an early class, is real. ``day_end`` is
    the school's own (app.school_hours); ``default_day`` says nobody has set it,
    so the message says where to."""
    out: list[str] = []
    for s in stops or []:
        if not isinstance(s, dict):
            continue
        d = str(s.get("drop_time") or "")
        if not _TIME.fullmatch(d):
            continue
        if time(int(d[:2]), int(d[3:])) <= day_end:
            name = " ".join(str(s.get("name") or "").split())
            out.append(f"The drop-off time at {name} ({d}) is not after school ends at {day_end_text}. "
                       "Check it is when the bus drops children on the way home.")
    if out and default_day:
        out.append(f"School hours are not set, so the day is taken to end at {day_end_text}: set Default "
                   "Class Timing in Setup > School Profile & Branding.")
    return out


def check_route(fields: dict, stored=None) -> None:
    """``fields``: what is being saved; ``stored``: the route as it is (an edit)."""

    def moved(k: str) -> bool:
        return k in fields and (stored is None or fields[k] != getattr(stored, k, None))

    if stored is None or moved("name"):
        _label(fields.get("name"), "Route name", max_len=128)
    if moved("fare") or (stored is None and "fare" in fields):
        fare = fields.get("fare") or 0
        if fare < 0 or fare > FARE_MAX:
            raise ValidationError(f"The fare is a monthly amount from 0 to {FARE_MAX:,}.")
    if moved("vehicle_no") and str(fields.get("vehicle_no") or "").strip():
        v = norm_code(fields.get("vehicle_no"))
        if not (_VEHICLE.fullmatch(v) or _BHARAT.fullmatch(v)):
            raise ValidationError("The bus is named by its registration number, like KA01AB1234: pick it from Manage Vehicle.")
    if moved("driver_name") and str(fields.get("driver_name") or "").strip():
        why = name_problem(fields.get("driver_name"), "Driver's name", max_len=128)
        if why:
            raise ValidationError(why)
    if moved("driver_phone") or (stored is None and fields.get("driver_phone")):
        check_mobile(fields.get("driver_phone"), "driver's phone")
    if moved("stops") or (stored is None and fields.get("stops")):
        check_stops(fields.get("stops") or [], getattr(stored, "stops", None) if stored is not None else None)


def check_boarding_stop(route_stops: list | None, stop_name: str | None) -> str | None:
    """The stop a child boards at, as the route spells it (BUG-256).

    Matched leniently — spacing and case are ignored — because the installed
    Android app sends the stop as typed text and updates slowly. A blank stop is
    accepted (the portal screens ask for one); only a stop the route does not
    have is refused, and the refusal names the route's stops."""
    names = [str(s.get("name") or "") for s in (route_stops or []) if isinstance(s, dict) and s.get("name")]
    typed = " ".join(str(stop_name or "").split())
    if not typed:
        return None
    if not names:
        return typed
    for n in names:
        if " ".join(n.split()).lower() == typed.lower():
            return n
    raise ValidationError(f"“{typed}” is not a stop on this route. Its stops are: {', '.join(names)}.")


def require_boarding_stop(route_stops: list | None, stop_name: str | None) -> str:
    """The stop a child boards at, which every assignment must name (BUG-256).

    ``check_boarding_stop`` matches the stop; this also refuses a blank one,
    and a route that has no stops for a child to board at."""
    names = [str(s.get("name") or "") for s in (route_stops or []) if isinstance(s, dict) and s.get("name")]
    if not names:
        raise ValidationError("This route has no stops yet. Add its stops on Routes & Assignments or Transport Setup, "
                              "then pick the stop where the student boards.")
    found = check_boarding_stop(route_stops, stop_name)
    if not found:
        raise ValidationError(f"Pick the stop where the student boards. This route's stops are: {', '.join(names)}.")
    return found


def usable_seats(value) -> int | None:
    """A vehicle's seats when they are a real count (1 to SEATS_MAX), else None:
    66666666666666 was shown as "1 of 66666666666666 seats taken" (BUG-257)."""
    try:
        n = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    return n if 1 <= n <= SEATS_MAX else None
