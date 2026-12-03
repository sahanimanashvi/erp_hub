"""A hostel stay ends by itself when its session is over and the school has moved on
(Principal sheet BUG-132).

A stay belongs to the academic session its first day (``from_date``) falls in. Once
that session has ended *and* a later session has begun, the stay is over: it is
ended the way a check-out ends it (status ``ended``). Its last day is the session's last
day; ``to_date`` is the day after, the leaving day, which is what a check-out's
``to_date`` means too (billing and the mess count up to, not including, it), so the
session's last day is billed and fed.

The second condition matters. A school that has not yet set up next year's session
keeps every stay when this year's end date passes; nothing is ended until the new
session exists and has started.

There is no cron: :func:`end_stays_of_closed_sessions` is a lazy sweep, run at the
start of the hostel calls that list beds or residents, and before a bed is given or
a hostel month billed, so a freed bed shows at once. It is one small read of the
school's sessions and, only when some session is over, one UPDATE. A stay already
ended is never touched again, so running it twice changes nothing.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Any, Iterable

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from skolar_common.audit import record_audit


@dataclass(frozen=True)
class ClosedSession:
    name: str
    start_date: date
    end_date: date


def closed_sessions(years: Iterable[Any], today: date) -> list[ClosedSession]:
    """The sessions whose stays are over: the session ended before today, and a later
    session (one that starts after it starts) has already begun. A session without
    both dates can be neither."""
    ys = [y for y in years if getattr(y, "start_date", None) and getattr(y, "end_date", None)]
    starts = [y.start_date for y in years if getattr(y, "start_date", None)]
    out = []
    for y in ys:
        if y.end_date >= today:
            continue
        if any(y.start_date < s <= today for s in starts):
            out.append(ClosedSession(str(y.name), y.start_date, y.end_date))
    return sorted(out, key=lambda c: c.end_date)


def session_closed_on(day: date, closed: Iterable[ClosedSession]) -> ClosedSession | None:
    """The closed session ``day`` falls in, if any."""
    return next((c for c in closed if c.start_date <= day <= c.end_date), None)


async def closed_sessions_of(db: AsyncSession, school_id: str, today: date | None = None) -> list[ClosedSession]:
    years = (await db.execute(text(
        "SELECT name, start_date, end_date FROM academic_years WHERE school_id = CAST(:sid AS uuid)"
    ), {"sid": str(school_id)})).all()
    return closed_sessions(years, today or date.today())


async def end_stays_of_closed_sessions(db: AsyncSession, school_id: str | None, today: date | None = None, *,
                                       closed: list[ClosedSession] | None = None) -> list[dict]:
    """End every active stay of the school whose session is over (see the module
    docstring). Returns the stays it ended: student, session and end date. ``closed``
    is the school's closed sessions when the caller has already read them."""
    if not school_id:
        return []
    if closed is None:
        closed = await closed_sessions_of(db, school_id, today)
    if not closed:
        return []
    params: dict = {"sid": str(school_id)}
    values = _values(closed, params)
    # DISTINCT ON: should two sessions overlap, a stay ends with the one that ends first.
    rows = (await db.execute(text(
        f"WITH c(name, start_date, end_date) AS (VALUES {values}), "
        "hit AS (SELECT DISTINCT ON (a.id) a.id, c.name, c.end_date AS last_day FROM hostel_allocations a "
        "JOIN c ON a.from_date BETWEEN c.start_date AND c.end_date "
        "WHERE a.school_id = CAST(:sid AS uuid) AND a.status = 'active' ORDER BY a.id, c.end_date) "
        "UPDATE hostel_allocations a SET status = 'ended', to_date = hit.last_day + 1, "
        "ended_reason = left('Session ' || hit.name || ' ended', 200), updated_at = now() "
        "FROM hit WHERE a.id = hit.id AND a.status = 'active' "
        "RETURNING a.id::text AS id, a.student_id::text AS student_id, hit.name AS session, hit.last_day, a.to_date, "
        "(SELECT trim(s.first_name || ' ' || coalesce(s.last_name, '')) FROM students s WHERE s.id = a.student_id) AS name"
    ), params)).all()
    out = []
    for r in rows:
        await record_audit(db, school_id=school_id, actor_user_id=None, action="hostel.vacate", entity_type="student",
                           entity_id=r.student_id, summary=f"Stay ended with the {r.session} session (last day {r.last_day}); left the hostel on {r.to_date}")
        out.append({"allocation_id": r.id, "student_id": r.student_id, "name": r.name, "session": r.session,
                    "last_day": r.last_day.isoformat(), "to_date": r.to_date.isoformat()})
    return out


# How long after the sweep ended them the rooms page still says whose stays ended with their session.
RECENT_DAYS = 60


def _values(closed: list[ClosedSession], params: dict) -> str:
    out = []
    for i, c in enumerate(closed):
        out.append(f"(CAST(:n{i} AS text), CAST(:s{i} AS date), CAST(:e{i} AS date))")
        params.update({f"n{i}": c.name, f"s{i}": c.start_date, f"e{i}": c.end_date})
    return ", ".join(out)


async def ended_recently(db: AsyncSession, school_id: str | None, closed: list[ClosedSession]) -> list[dict]:
    """The stays ended with their session in the last RECENT_DAYS (counted from when they
    were ended, which is when the next session began or was set up): what the rooms page
    shows, so a bed freed by the session is explained, with the day the stay ended."""
    if not school_id or not closed:
        return []
    params: dict = {"sid": str(school_id), "days": RECENT_DAYS}
    rows = (await db.execute(text(
        f"WITH c(name, start_date, end_date) AS (VALUES {_values(closed, params)}) "
        "SELECT a.id::text AS id, a.student_id::text AS student_id, a.to_date, c.end_date AS last_day, c.name AS session, "
        "trim(s.first_name || ' ' || coalesce(s.last_name, '')) AS name "
        "FROM hostel_allocations a JOIN c ON a.to_date = c.end_date + 1 AND a.ended_reason = left('Session ' || c.name || ' ended', 200) "
        "JOIN students s ON s.id = a.student_id "
        "WHERE a.school_id = CAST(:sid AS uuid) AND a.status = 'ended' AND a.updated_at > now() - make_interval(days => :days) "
        "ORDER BY a.to_date DESC, s.first_name, s.last_name"
    ), params)).all()
    return [{"allocation_id": r.id, "student_id": r.student_id, "name": r.name, "session": r.session,
             "last_day": r.last_day.isoformat(), "to_date": r.to_date.isoformat()} for r in rows]
