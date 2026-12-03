"""Bug sheet round 10 (Principal Portal), Hostel BUG-132: the stay ends by itself when
the session ends. Rooms & Beds says so, refuses a bed in a session that is over (the
next begun), and names the stays its session ended, with the day they ended."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
ROOMS = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "hostel" / "rooms" / "page.tsx"
TYPES = ERP / "packages" / "shared-api" / "src" / "hostel.ts"
HOSTEL = ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "hostel.py"
STAYS = ERP / "libs" / "py-common" / "skolar_common" / "hostel_stays.py"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def _allocate() -> str:
    src = _r(ROOMS)
    return src[src.index("function Allocate("):src.index("function ResidentPanel(")]


def test_give_a_bed_says_when_the_stay_ends() -> None:
    src = _r(ROOMS)
    assert 'const SESSION_END_NOTE = "A stay ends on its own when its session closes and the next session has begun; its last day is the session\'s last day.";' in src
    a = _allocate()
    assert 'data-testid="alloc-session-end"' in a
    assert "This stay ends on its own with the ${year.name} session (last day ${fmtDay(year.end_date)}), once the next session has begun." in a


def test_give_a_bed_refuses_a_session_that_is_over() -> None:
    a = _allocate()
    assert "const yearClosed = !!(year?.start_date && year.end_date && year.end_date < today()" in a
    assert "years.some((y) => !!y.start_date && y.start_date > year.start_date! && y.start_date <= today())" in a
    assert "so its stays have ended. Choose a session that has not ended." in a
    # fromProblem already disables Give the bed.
    assert "disabled={save.isPending || !student || !!fromProblem}" in a


def test_rooms_name_the_stays_the_session_ended() -> None:
    src = _r(ROOMS)
    assert "const endedNow = q.data?.ended_by_session ?? [];" in src
    assert 'data-testid="hostel-ended-by-session"' in src
    assert "ended with the {endedNow[0]?.session} session (last day {fmtDay(endedNow[0]?.last_day ?? \"\")})" in src
    assert "to_date ?? " not in src  # the leaving day is never shown as the last day
    assert 'data-testid="hostel-session-end-note"' in src
    assert "last_day: string;" in _r(TYPES)


def test_the_server_sweeps_and_refuses() -> None:
    h = _r(HOSTEL)
    assert '"ended_by_session": await ended_recently(db, principal.school_id, closed)}' in h
    assert "Give the bed in a session that has not ended." in h
    s = _r(STAYS)
    # The guard that keeps a school without next year's session from losing every bed.
    assert "if any(y.start_date < s <= today for s in starts):" in s
    assert "to_date = hit.last_day + 1" in s
    assert "a.to_date = c.end_date + 1" in s
