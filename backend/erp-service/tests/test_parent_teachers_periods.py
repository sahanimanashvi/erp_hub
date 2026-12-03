"""Parent BUG-046: periods a week come from the timetable when it has them."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import teaching  # noqa: E402

ENG, GK = uuid.uuid4(), uuid.uuid4()


class _Res:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return self.rows


class _DB:
    def __init__(self, *results):
        self.results = list(results)

    async def execute(self, *_a, **_k):
        return _Res(self.results.pop(0))


def test_periods_a_week_from_the_timetable(monkeypatch):
    sec, cls = NS(id=uuid.uuid4(), name="A", class_teacher_id=None), NS(id=uuid.uuid4(), name="Class 3")

    async def sac(_db, _sid):
        return sec, cls

    async def subjects(_db, _cls):
        return [NS(id=ENG, name="English", class_id=cls.id), NS(id=GK, name="GK", class_id=cls.id)]

    monkeypatch.setattr(teaching, "_section_and_class", sac)
    monkeypatch.setattr(teaching, "class_subjects", subjects)
    puja = dict(staff_id=uuid.uuid4(), first_name="Puja", last_name="Bansal", user_id=None, designation=None)
    assigned = [NS(subject_id=ENG, role="primary", periods_per_week=None, **puja),
                NS(subject_id=GK, role="primary", periods_per_week=4, **puja)]
    timetable = [NS(subject_id=ENG, n=6)]
    out = asyncio.run(teaching.section_teachers(_DB(assigned, timetable), sec.id))
    weeks = {s["subject"]: s["periods_per_week"] for s in out["subjects"]}
    assert weeks == {"English": 6, "GK": 4}  # the timetable's 6; GK keeps the assignment's 4
