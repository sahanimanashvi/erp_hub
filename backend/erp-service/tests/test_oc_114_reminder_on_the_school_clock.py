"""OC-114: the 15-minute reminder goes out 15 minutes before the class, school time.

T1 scheduled a class for 4:51 PM at 16:31 IST and no reminder came. The sweep
compared the class's wall-clock time with datetime.now(), and the server is on
UTC: at 16:36 IST it looked for classes starting before 11:21, so this one was
reminded at 22:06 IST, after it had ended. The sweep now reads the school's clock.
"""

from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager
from datetime import date, datetime, time
from types import SimpleNamespace
from zoneinfo import ZoneInfo

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app import class_reminders  # noqa: E402

IST = ZoneInfo("Asia/Kolkata")


class _DB:
    def __init__(self):
        self.params: list[dict] = []

    async def execute(self, _stmt, params=None):
        self.params.append(params or {})
        return SimpleNamespace(all=lambda: [])


def _sweep(monkeypatch, school_moment: datetime):
    db = _DB()

    @asynccontextmanager
    async def session(*_a, **_k):
        yield db

    monkeypatch.setattr(class_reminders, "tenant_session", session)
    monkeypatch.setattr(class_reminders, "school_now", lambda: school_moment)
    asyncio.run(class_reminders.sweep(None))
    return db.params


def test_oc_114_the_reminder_window_is_on_the_school_clock(monkeypatch):
    # 16:36 IST is 11:06 UTC; the class starts at 16:51 IST.
    due, _stale = _sweep(monkeypatch, datetime(2026, 10, 27, 16, 36, tzinfo=IST))
    assert due == {"today": date(2026, 10, 27), "now": time(16, 36), "until": time(16, 51)}
    assert due["now"] < time(16, 51) <= due["until"]


def test_oc_114_a_forgotten_room_is_judged_on_the_school_clock_too(monkeypatch):
    params = _sweep(monkeypatch, datetime(2026, 10, 27, 19, 0, tzinfo=IST))
    assert params[-1] == {"cutoff": datetime(2026, 10, 27, 17, 0)}


def test_oc_114_a_given_moment_is_still_used_as_given(monkeypatch):
    db = _DB()

    @asynccontextmanager
    async def session(*_a, **_k):
        yield db

    monkeypatch.setattr(class_reminders, "tenant_session", session)
    asyncio.run(class_reminders.sweep(None, now=datetime(2026, 10, 27, 9, 0)))
    assert db.params[0]["now"] == time(9, 0)
