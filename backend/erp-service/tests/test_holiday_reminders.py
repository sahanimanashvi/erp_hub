"""Advance holiday-reminder tests — the sweep logic against a stub session.

No database: a fake AsyncSession returns canned rows, so what is under test is
which holidays are picked up, who gets told, and whether the idempotency guard
actually suppresses a second send.

Runs two ways:
    ../../.venv-local/bin/python -m pytest tests/test_holiday_reminders.py
    ../../.venv-local/bin/python tests/test_holiday_reminders.py
"""

from __future__ import annotations

import asyncio
import sys
from contextlib import asynccontextmanager
from datetime import date, timedelta
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))

from skolar_common import holiday_reminders as hr  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"
HOLIDAY_ID = "22222222-2222-2222-2222-222222222222"
TEACHER = "33333333-3333-3333-3333-333333333333"
STUDENT = "44444444-4444-4444-4444-444444444444"


class _Row:
    def __init__(self, **kw):
        self.__dict__.update(kw)


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows

    def first(self):
        return self._rows[0] if self._rows else None


class _StubSession:
    """Answers each query by matching on the SQL text, and records inserts."""

    def __init__(self, *, due, already_sent, members):
        self.due, self.already_sent, self.members = due, already_sent, members
        self.notified: list[dict] = []

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        if "FROM module_records" in sql:
            return _Result(self.due if params["on_date"] == self.due_date else [])
        if "FROM notifications" in sql:
            return _Result([_Row(x=1)] if self.already_sent else [])
        if "FROM memberships" in sql and ":ids" in sql:
            # notify_users' check that each recipient belongs to the school.
            return _Result([_Row(uid=u) for u in params["ids"] if u in self.members])
        if "FROM memberships" in sql:
            self.roles_asked = params["roles"]
            return _Result([_Row(user_id=u) for u in self.members])
        if "INSERT INTO notifications" in sql:
            self.notified.extend(params if isinstance(params, list) else [params])
            return _Result([])
        return _Result([])

    @asynccontextmanager
    async def begin_nested(self):
        yield


def _factory(session):
    @asynccontextmanager
    async def fake_tenant_session(_factory, **kw):
        yield session

    return fake_tenant_session


def test_reminds_three_days_ahead(monkeypatch):
    today = date(2026, 8, 18)
    s = _StubSession(
        due=[_Row(id=HOLIDAY_ID, school_id=SCHOOL,
                  data={"name": "Diwali Holiday", "date": "2026-08-21", "type": "Public Holiday"})],
        already_sent=False, members=[TEACHER, STUDENT],
    )
    s.due_date = "2026-08-21"          # exactly today + 3
    monkeypatch.setattr(hr, "tenant_session", _factory(s))
    written = asyncio.run(hr.send_due_reminders(object(), days_ahead=3, today=today))

    assert written == 2, written
    assert {n["uid"] for n in s.notified} == {TEACHER, STUDENT}
    assert s.notified[0]["title"] == "Diwali Holiday is in 3 days", s.notified[0]["title"]
    assert s.notified[0]["kind"] == hr.REMINDER_KIND


def test_targets_the_right_day_only(monkeypatch):
    """A holiday four days out is not due when the window is three."""
    today = date(2026, 8, 18)
    s = _StubSession(due=[_Row(id=HOLIDAY_ID, school_id=SCHOOL, data={"name": "X", "date": "2026-08-22"})],
                     already_sent=False, members=[TEACHER])
    s.due_date = "2026-08-22"          # query asks for the 21st, stub answers []
    monkeypatch.setattr(hr, "tenant_session", _factory(s))
    assert asyncio.run(hr.send_due_reminders(object(), days_ahead=3, today=today)) == 0
    assert s.notified == []


def test_does_not_resend(monkeypatch):
    """The guard makes a repeat sweep a no-op, so restarts can't double-notify."""
    today = date(2026, 8, 18)
    s = _StubSession(
        due=[_Row(id=HOLIDAY_ID, school_id=SCHOOL, data={"name": "Diwali", "date": "2026-08-21"})],
        already_sent=True, members=[TEACHER, STUDENT],
    )
    s.due_date = "2026-08-21"
    monkeypatch.setattr(hr, "tenant_session", _factory(s))
    assert asyncio.run(hr.send_due_reminders(object(), days_ahead=3, today=today)) == 0
    assert s.notified == []


def test_only_staff_and_students(monkeypatch):
    today = date(2026, 8, 18)
    s = _StubSession(due=[_Row(id=HOLIDAY_ID, school_id=SCHOOL, data={"name": "D", "date": "2026-08-21"})],
                     already_sent=False, members=[TEACHER])
    s.due_date = "2026-08-21"
    monkeypatch.setattr(hr, "tenant_session", _factory(s))
    asyncio.run(hr.send_due_reminders(object(), days_ahead=3, today=today))
    assert "parent" not in s.roles_asked, s.roles_asked
    assert set(s.roles_asked) == {"teacher", "student", "staff"}


def test_tomorrow_reads_naturally(monkeypatch):
    today = date(2026, 8, 18)
    s = _StubSession(due=[_Row(id=HOLIDAY_ID, school_id=SCHOOL, data={"name": "Christmas", "date": "2026-08-19"})],
                     already_sent=False, members=[TEACHER])
    s.due_date = "2026-08-19"
    monkeypatch.setattr(hr, "tenant_session", _factory(s))
    asyncio.run(hr.send_due_reminders(object(), days_ahead=1, today=today))
    assert s.notified[0]["title"] == "Christmas is tomorrow", s.notified[0]["title"]


def test_sweep_never_raises(monkeypatch):
    """A broken session must not take the backend's startup task down."""
    class _Boom:
        async def execute(self, *a, **k):
            raise RuntimeError("db is gone")

    monkeypatch.setattr(hr, "tenant_session", _factory(_Boom()))
    assert asyncio.run(hr.send_due_reminders(object(), days_ahead=3, today=date(2026, 8, 18))) == 0


class _MonkeyPatch:
    def __init__(self):
        self._undo = []

    def setattr(self, obj, name, value):
        self._undo.append((obj, name, getattr(obj, name)))
        setattr(obj, name, value)

    def undo(self):
        for obj, name, old in reversed(self._undo):
            setattr(obj, name, old)
        self._undo.clear()


def _run_standalone() -> int:
    tests = [(n, f) for n, f in sorted(globals().items())
             if n.startswith("test_") and callable(f)]
    passed, failures = 0, []
    for name, fn in tests:
        mp = _MonkeyPatch()
        try:
            kwargs = {"monkeypatch": mp} if "monkeypatch" in fn.__code__.co_varnames else {}
            result = fn(**kwargs)
            if asyncio.iscoroutine(result):
                asyncio.run(result)
            passed += 1
            print(f"  PASS  {name}")
        except Exception as exc:  # noqa: BLE001
            failures.append((name, exc))
            print(f"  FAIL  {name}: {type(exc).__name__}: {exc}")
        finally:
            mp.undo()
    print(f"\n{passed}/{len(tests)} passed")
    if failures:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(_run_standalone())
