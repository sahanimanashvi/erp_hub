"""A child's attendance, day by day, as a parent should read it (Parent BUG-014 to 018).

The daily register alone said "100%" for a month in which two days were marked:
the school days nobody marked simply were not there, the periods a child missed
inside a "present" day were invisible, and a Sunday could carry a mark. This
lays the month out as the school ran it:

* a **school day** is a weekday the class's timetable has periods on, that is
  not a holiday in the Academic Calendar, up to today;
* each school day is present / absent / late as marked, or **not marked**;
* a holiday on a timetable weekday is shown as the holiday, so a gap is explained;
* the periods marked that day ride along, so "absent in GK on the 5th" is visible
  under a day the register calls present;
* a Sunday or holiday with nothing marked is no school day (a holiday is shown
  by name when it falls on a timetable weekday); one the school did hold, a
  compensatory Sunday or a called-off holiday with a register, counts as a
  school day and is labelled as the extra day it was.

Pure: the route reads the rows and hands them in.
"""
from __future__ import annotations

from datetime import date, timedelta

ATTENDED = ("present", "late")


def month_span(month: str | None, today: date) -> tuple[date, date]:
    """``YYYY-MM`` to its first and last day; the current month when omitted."""
    if month:
        try:
            y, m = (int(x) for x in month.split("-", 1))
            first = date(y, m, 1)
        except (TypeError, ValueError):
            raise ValueError("month is YYYY-MM") from None
    else:
        first = today.replace(day=1)
    nxt = date(first.year + (first.month == 12), first.month % 12 + 1, 1)
    return first, nxt - timedelta(days=1)


def register(
    start: date,
    end: date,
    *,
    today: date,
    weekdays: set[int],
    closed: dict[date, str],
    daily: dict[date, str],
    periods: dict[date, list[dict]],
) -> dict:
    """The days from ``end`` back to ``start`` (newest first) and their totals.

    ``weekdays`` are the timetable's days, Monday = 0. ``closed`` maps a holiday
    to its name. ``daily`` is the day's register mark; ``periods`` the period
    marks of each day (``period_no``, ``subject``, ``status``).
    """
    last = min(end, today)
    days: list[dict] = []
    totals = {"school_days": 0, "marked": 0, "not_marked": 0, "present": 0, "absent": 0, "late": 0,
              "periods_held": 0, "periods_attended": 0, "days_with_missed_periods": 0}
    d = last
    while d >= start:
        marked = daily.get(d)
        ps = sorted(periods.get(d, []), key=lambda p: p.get("period_no") or 0)
        holiday = closed.get(d)
        sunday = d.weekday() == 6
        timetabled = d.weekday() in weekdays if weekdays else d.weekday() < 5
        regular = timetabled and not holiday and not sunday
        # A register on a Sunday or holiday means the school held that day.
        school_day = regular or bool(marked)
        row: dict | None = None
        if marked or ps:
            status = marked or "not_marked"
            row = {"date": d.isoformat(), "status": status, "periods": ps}
            if not regular:
                row["extra"] = holiday or ("Sunday" if sunday else "No classes on the timetable")
        elif holiday and timetabled:
            row = {"date": d.isoformat(), "status": "holiday", "holiday": holiday, "periods": []}
        elif school_day:
            row = {"date": d.isoformat(), "status": "not_marked", "periods": []}
        if row is not None:
            days.append(row)
        if school_day:
            totals["school_days"] += 1
            if marked:
                totals["marked"] += 1
                totals[marked] = totals.get(marked, 0) + 1
            else:
                totals["not_marked"] += 1
        held = len(ps)
        attended = sum(1 for p in ps if p.get("status") in ATTENDED)
        totals["periods_held"] += held
        totals["periods_attended"] += attended
        if attended < held:
            totals["days_with_missed_periods"] += 1
        d -= timedelta(days=1)
    att = totals["present"] + totals["late"]
    totals["percent"] = round(att / totals["marked"] * 100) if totals["marked"] else None
    totals["periods_percent"] = (round(totals["periods_attended"] / totals["periods_held"] * 100)
                                 if totals["periods_held"] else None)
    return {"from": start.isoformat(), "to": end.isoformat(), "days": days, **totals}
