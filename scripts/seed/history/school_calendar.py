"""Green Valley's calendar: the days the school was shut, and the days it marked.

A Bengaluru CBSE day school on a Monday-Friday timetable (the timetable has no
Saturday periods, and the parent calendar counts a weekday of the child's
timetable as a school day). The session opens on 1 April, breaks for summer from
mid-April to the end of May, has a Dasara break in October, a winter break over
Christmas and New Year, and closes after the annual results in late March.

Dates are the Karnataka government's public holidays for each year. Festivals on
a lunar calendar move, so every year is written out rather than computed.

``closed_days()`` is what every other step uses: attendance, exam papers,
homework and payroll all skip a closed day, exactly as the app does
(``holidays.py``: every type except "School Function" closes school).
"""
from __future__ import annotations

from datetime import date, timedelta

# (name, start, end or None, type). Types are the four the Add Holiday form offers.
PH, RH, FN, VAC = "Public Holiday", "Restricted", "School Function", "Vacation"

HOLIDAYS: dict[str, list[tuple[str, date, date | None, str]]] = {
    "2024-25": [
        ("Ugadi", date(2024, 4, 9), None, PH),
        ("Ramzan (Eid ul-Fitr)", date(2024, 4, 11), None, PH),
        ("Summer Vacation", date(2024, 4, 13), date(2024, 5, 31), VAC),
        ("Bakrid (Eid al-Adha)", date(2024, 6, 17), None, PH),
        ("Muharram", date(2024, 7, 17), None, PH),
        ("Independence Day", date(2024, 8, 15), None, PH),
        ("Sri Krishna Janmashtami", date(2024, 8, 26), None, RH),
        ("Ganesh Chaturthi", date(2024, 9, 6), None, PH),
        ("Eid-e-Milad", date(2024, 9, 16), None, PH),
        ("Gandhi Jayanti", date(2024, 10, 2), None, PH),
        ("Dasara Break", date(2024, 10, 3), date(2024, 10, 13), VAC),
        ("Maharshi Valmiki Jayanti", date(2024, 10, 17), None, PH),
        ("Naraka Chaturdashi", date(2024, 10, 31), None, PH),
        ("Kannada Rajyotsava", date(2024, 11, 1), None, PH),
        ("Kanakadasa Jayanti", date(2024, 11, 18), None, PH),
        ("Winter Break", date(2024, 12, 23), date(2025, 1, 1), VAC),
        ("Makara Sankranti", date(2025, 1, 14), None, PH),
        ("Maha Shivaratri", date(2025, 2, 26), None, PH),
        ("Session Close (after results)", date(2025, 3, 26), date(2025, 3, 31), VAC),
    ],
    "2025-26": [
        ("Mahavir Jayanti", date(2025, 4, 10), None, PH),
        ("Summer Vacation", date(2025, 4, 12), date(2025, 5, 31), VAC),
        ("Bakrid (Eid al-Adha)", date(2025, 6, 7), None, PH),
        ("Independence Day", date(2025, 8, 15), None, PH),
        ("Ganesh Chaturthi", date(2025, 8, 27), None, PH),
        ("Eid-e-Milad", date(2025, 9, 5), None, PH),
        ("Dasara Break", date(2025, 9, 22), date(2025, 10, 2), VAC),
        ("Maharshi Valmiki Jayanti", date(2025, 10, 7), None, PH),
        ("Naraka Chaturdashi", date(2025, 10, 20), None, PH),
        ("Balipadyami (Deepavali)", date(2025, 10, 22), None, PH),
        ("Winter Break", date(2025, 12, 24), date(2026, 1, 1), VAC),
        ("Makara Sankranti", date(2026, 1, 15), None, PH),
        ("Republic Day", date(2026, 1, 26), None, PH),
        ("Ugadi", date(2026, 3, 19), None, PH),
        ("Session Close (after results)", date(2026, 3, 26), date(2026, 3, 31), VAC),
    ],
    "2026-27": [
        ("Good Friday", date(2026, 4, 3), None, PH),
        ("Summer Vacation", date(2026, 4, 11), date(2026, 5, 31), VAC),
        ("Muharram", date(2026, 6, 26), None, PH),
        ("Eid-e-Milad", date(2026, 8, 26), None, PH),
        ("Sri Krishna Janmashtami", date(2026, 9, 4), None, RH),
        ("Ganesh Chaturthi", date(2026, 9, 14), None, PH),
        ("Gandhi Jayanti", date(2026, 10, 2), None, PH),
        ("Dasara Break", date(2026, 10, 12), date(2026, 10, 21), VAC),
        ("Maharshi Valmiki Jayanti", date(2026, 10, 26), None, PH),
        ("Balipadyami (Deepavali)", date(2026, 11, 10), None, PH),
        ("Kanakadasa Jayanti", date(2026, 11, 27), None, PH),
        ("Christmas", date(2026, 12, 25), None, PH),
        ("Winter Break", date(2026, 12, 24), date(2027, 1, 1), VAC),
        ("Makara Sankranti", date(2027, 1, 14), None, PH),
        ("Republic Day", date(2027, 1, 26), None, PH),
        ("Ramzan (Eid ul-Fitr)", date(2027, 3, 10), None, PH),
        ("Session Close (after results)", date(2027, 3, 26), date(2027, 3, 31), VAC),
    ],
}

# School functions: on the calendar, but the school is open (and attendance marked).
FUNCTIONS: dict[str, list[tuple[str, date, str]]] = {
    "2024-25": [
        ("Investiture Ceremony", date(2024, 6, 21), "Student council and house captains take office."),
        ("Independence Day Assembly", date(2024, 8, 14), "Flag hoisting rehearsal and cultural programme."),
        ("Teachers' Day", date(2024, 9, 5), "Students host the day for their teachers."),
        ("Children's Day", date(2024, 11, 14), "Fun fair and talent show."),
        ("Annual Sports Day", date(2024, 12, 14), "House events on the main ground."),
        ("Annual Day - 'Rangotsava'", date(2025, 1, 24), "Cultural evening in the auditorium."),
        ("Science Exhibition", date(2025, 2, 7), "Projects from Classes 6 to 12."),
    ],
    "2025-26": [
        ("Investiture Ceremony", date(2025, 6, 20), "Student council and house captains take office."),
        ("Independence Day Assembly", date(2025, 8, 14), "Flag hoisting rehearsal and cultural programme."),
        ("Teachers' Day", date(2025, 9, 5), "Students host the day for their teachers."),
        ("Children's Day", date(2025, 11, 14), "Fun fair and talent show."),
        ("Annual Sports Day", date(2025, 12, 13), "House events on the main ground."),
        ("Annual Day - 'Rangotsava'", date(2026, 1, 23), "Cultural evening in the auditorium."),
        ("Science Exhibition", date(2026, 2, 6), "Projects from Classes 6 to 12."),
        ("Farewell for Class 12", date(2026, 2, 13), "Class 11 hosts the outgoing batch."),
    ],
    "2026-27": [
        ("Investiture Ceremony", date(2026, 6, 19), "Student council and house captains take office."),
        ("Independence Day Assembly", date(2026, 8, 14), "Flag hoisting rehearsal and cultural programme."),
        ("Teachers' Day", date(2026, 9, 4), "Students host the day for their teachers."),
        ("Children's Day", date(2026, 11, 13), "Fun fair and talent show."),
        ("Annual Sports Day", date(2026, 12, 12), "House events on the main ground."),
        ("Annual Day - 'Rangotsava'", date(2027, 1, 22), "Cultural evening in the auditorium."),
        ("Science Exhibition", date(2027, 2, 5), "Projects from Classes 6 to 12."),
        ("Farewell for Class 12", date(2027, 2, 12), "Class 11 hosts the outgoing batch."),
    ],
}


def _expand(start: date, end: date | None) -> list[date]:
    end = end or start
    return [start + timedelta(days=i) for i in range((end - start).days + 1)]


def closed_days(session: str) -> set[date]:
    days: set[date] = set()
    for _name, start, end, kind in HOLIDAYS.get(session, []):
        if kind != FN:
            days.update(_expand(start, end))
    return days


ALL_CLOSED: set[date] = set().union(*(closed_days(s) for s in HOLIDAYS))


def is_school_day(d: date) -> bool:
    return d.weekday() < 5 and d not in ALL_CLOSED


def school_days(start: date, end: date) -> list[date]:
    """Every Monday-Friday the school was open between ``start`` and ``end``."""
    out, d = [], start
    while d <= end:
        if is_school_day(d):
            out.append(d)
        d += timedelta(days=1)
    return out


def next_school_day(d: date) -> date:
    while not is_school_day(d):
        d += timedelta(days=1)
    return d


def prev_school_day(d: date) -> date:
    while not is_school_day(d):
        d -= timedelta(days=1)
    return d


def run(ctx) -> None:
    """Write the holidays and school functions as the Holiday and Events modules store them."""
    def published(session: str, d: date):
        """The session's calendar goes out in mid-March, before the session opens;
        the first one was entered at go-live."""
        y = int(session[:4])
        return ctx.at(min(max(date(y, 3, 14), date(2024, 3, 20)), d, ctx.today), 11)

    for session, rows in HOLIDAYS.items():
        for name, start, end, kind in rows:
            created = published(session, start)
            ctx.record("holidays", {"name": name, "date": start.isoformat()}, {
                "end_date": (end or start).isoformat(), "type": kind,
                "description": f"{name} ({session})" if kind != VAC else f"School closed - {name.lower()}.",
            }, created=created)
            ctx.count("holidays")
    for session, rows in FUNCTIONS.items():
        for title, d, desc in rows:
            created = published(session, d)
            ctx.record("events", {"title": title, "date": d.isoformat()}, {
                "venue": "School Auditorium" if "Day" in title and "Sports" not in title else
                         ("Main Ground" if "Sports" in title else "School Campus"),
                "audience": "Students, Teachers & staff, Parents", "description": desc,
            }, created=created)
            ctx.count("events")
