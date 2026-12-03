"""Principal sheet BUG-132: a hostel stay ends by itself when its session is over and
the school has moved on (a later session has begun), on the session's last day. A
school that has not started next year's session keeps every stay."""

from __future__ import annotations

import asyncio
import os
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common import hostel_stays  # noqa: E402
from skolar_common.hostel_stays import closed_sessions, end_stays_of_closed_sessions, session_closed_on  # noqa: E402

Y24 = SimpleNamespace(name="2024-25", start_date=date(2024, 4, 1), end_date=date(2025, 3, 31))
Y25 = SimpleNamespace(name="2025-26", start_date=date(2025, 4, 1), end_date=date(2026, 3, 31))
Y26 = SimpleNamespace(name="2026-27", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31))
TODAY = date(2026, 11, 27)


def names(years, today=TODAY):
    return [c.name for c in closed_sessions(years, today)]


def test_an_ended_session_closes_once_a_later_one_has_begun():
    assert names([Y25, Y26]) == ["2025-26"]
    assert names([Y24, Y25, Y26]) == ["2024-25", "2025-26"]


def test_no_later_session_begun_keeps_the_stays():
    # The local DB's case: 2025-26 ended on 31 Mar 2026 and nothing comes after it.
    assert names([Y25]) == []
    # Next year set up but not started yet: still nothing ends.
    assert names([Y25, Y26], today=date(2026, 3, 31)) == []
    assert names([Y25, Y26], today=date(2026, 3, 20)) == []


def test_the_current_session_is_never_closed():
    assert "2026-27" not in names([Y25, Y26])
    # On the session's own last day it is not over yet.
    assert names([Y25, Y26], today=date(2026, 3, 31)) == []
    # The day the next begins, the last one closes.
    assert names([Y25, Y26], today=date(2026, 4, 1)) == ["2025-26"]


def test_a_session_without_dates_neither_closes_nor_counts():
    undated = SimpleNamespace(name="Draft", start_date=None, end_date=None)
    assert names([Y25, undated]) == []
    assert names([undated, Y25, Y26]) == ["2025-26"]


def test_the_closed_session_a_day_falls_in():
    closed = closed_sessions([Y24, Y25, Y26], TODAY)
    assert session_closed_on(date(2025, 6, 1), closed).name == "2025-26"
    assert session_closed_on(date(2024, 4, 1), closed).name == "2024-25"
    assert session_closed_on(date(2026, 6, 1), closed) is None


class _DB:
    """Answers the sessions read and records the UPDATE the sweep sends."""

    def __init__(self, years, ended=()):
        self.years, self.ended, self.sql = years, list(ended), []

    async def execute(self, stmt, params=None):
        q = str(stmt)
        self.sql.append((q, params or {}))
        rows = self.years if "FROM academic_years" in q else self.ended if q.startswith("WITH") else []
        return SimpleNamespace(all=lambda: rows)


def _run(db):
    audits = []

    async def fake_audit(_db, **kw):
        audits.append(kw)

    real = hostel_stays.record_audit
    hostel_stays.record_audit = fake_audit
    try:
        out = asyncio.run(end_stays_of_closed_sessions(db, "11111111-1111-1111-1111-111111111111", TODAY))
    finally:
        hostel_stays.record_audit = real
    return out, audits


def test_the_sweep_ends_active_stays_of_a_closed_session_on_its_last_day():
    ended = [SimpleNamespace(id="a1", student_id="s1", session="2025-26", last_day=date(2026, 3, 31), to_date=date(2026, 4, 1),
                             name="Asha Rao")]
    db = _DB([Y25, Y26], ended)
    out, audits = _run(db)
    q, p = db.sql[-1]
    assert q.startswith("WITH c(name, start_date, end_date) AS (VALUES")
    # Only stays still active, of this school, whose first day falls in the closed session.
    assert "a.school_id = CAST(:sid AS uuid) AND a.status = 'active'" in q
    assert "a.from_date BETWEEN c.start_date AND c.end_date" in q
    # to_date is the leaving day, the day after the session's last, as a check-out stores it:
    # billing and the mess count up to it, so 31 Mar is billed and fed.
    assert "status = 'ended', to_date = hit.last_day + 1" in q
    assert "FROM hit WHERE a.id = hit.id AND a.status = 'active'" in q  # twice is a no-op
    assert p["n0"] == "2025-26" and p["s0"] == date(2025, 4, 1) and p["e0"] == date(2026, 3, 31)
    assert "n1" not in p  # the current session is not in the list
    assert out == [{"allocation_id": "a1", "student_id": "s1", "name": "Asha Rao", "session": "2025-26",
                    "last_day": "2026-03-31", "to_date": "2026-04-01"}]
    # Recorded like a check-out.
    assert audits[0]["action"] == "hostel.vacate" and audits[0]["entity_id"] == "s1"
    assert audits[0]["summary"] == "Stay ended with the 2025-26 session (last day 2026-03-31); left the hostel on 2026-04-01"


def test_the_sweep_sends_no_update_when_no_later_session_has_begun():
    db = _DB([Y25])
    out, audits = _run(db)
    assert out == [] and audits == []
    assert len(db.sql) == 1 and "FROM academic_years" in db.sql[0][0]


def test_the_sweep_needs_a_school():
    db = _DB([Y25, Y26])
    assert asyncio.run(end_stays_of_closed_sessions(db, None, TODAY)) == []
    assert db.sql == []


def test_the_hostel_calls_sweep_first():
    src = (_HERE.parents[1] / "app" / "api" / "routes" / "hostel.py").read_text(encoding="utf-8")
    for fn in ("async def list_rooms(", "async def residents(", "async def summary(", "async def mess_day(",
               "async def list_passes(", "async def vacate(", "async def update_room(", "async def delete_room(",
               "async def shift(", "async def request_pass("):
        body = src[src.index(fn):]
        body = body[:body.index("\n@router")] if "\n@router" in body else body
        assert "_sweep(db, principal)" in body or "end_stays_of_closed_sessions(db" in body, fn
    allocate = src[src.index("async def allocate("):src.index("async def vacate(")]
    assert allocate.index("end_stays_of_closed_sessions(db, sid, closed=closed)") < allocate.index("await _place(")
    assert "session_closed_on(from_date, closed)" in allocate
    pay = (_HERE.parents[2] / "payment-service" / "app" / "api" / "routes" / "fee_hostel.py").read_text(encoding="utf-8")
    assert pay.count("await end_stays_of_closed_sessions(db,") == 2
