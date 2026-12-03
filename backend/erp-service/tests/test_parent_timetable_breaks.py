"""Parent BUG-040: the child's week can carry its breaks, labelled, on request."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import time
from pathlib import Path
from types import SimpleNamespace

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.people import child_timetable  # noqa: E402

CHILD = str(uuid.uuid4())


class _Res:
    def __init__(self, rows):
        self.rows = rows

    def first(self):
        return self.rows[0] if self.rows else None

    def all(self):
        return self.rows


class _DB:
    def __init__(self, slots):
        self.calls, self.slots = [], slots

    async def execute(self, stmt, params=None):
        self.calls.append(params or {})
        if len(self.calls) == 1:
            return _Res([SimpleNamespace(id=CHILD, section_id=uuid.uuid4())])
        return _Res(self.slots)


def _slot(n, subject, is_break=False, teacher="Puja Bansal"):
    return SimpleNamespace(day_of_week=0, period_no=n, start_time=time(10 + n, 0), end_time=time(10 + n, 40),
                           subject=subject, is_break=is_break, teacher=teacher)


def test_breaks_come_labelled_when_asked():
    db = _DB([_slot(3, "Maths"), _slot(4, "Lunch", is_break=True, teacher=None)])
    out = asyncio.run(child_timetable(CHILD, breaks=True, principal=SimpleNamespace(user_id=uuid.uuid4()), db=db))
    assert db.calls[1]["breaks"] is True
    assert out[1] == {"day_of_week": 0, "period_no": 4, "start_time": "14:00", "end_time": "14:40",
                      "subject": "Lunch", "teacher": None, "is_break": True}


def test_periods_only_by_default():
    db = _DB([_slot(3, "Maths")])
    out = asyncio.run(child_timetable(CHILD, breaks=False, principal=SimpleNamespace(user_id=uuid.uuid4()), db=db))
    assert db.calls[1]["breaks"] is False
    assert "is_break" not in out[0]
