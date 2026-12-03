"""Principal BUG-105: a student whose marks are still to come has no result yet,
not a fail."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import exam_papers  # noqa: E402

P1, P2 = uuid.uuid4(), uuid.uuid4()
S_DONE, S_FAIL, S_NONE, S_HALF = (uuid.uuid4() for _ in range(4))


def _paper(pid):
    return SimpleNamespace(id=pid, subject_name="Maths" if pid == P1 else "Science", max_marks=100, pass_marks=33)


def _student(sid, n):
    return SimpleNamespace(id=sid, first_name=f"S{n}", last_name="", roll_no=str(n), admission_no=None)


def _mark(pid, sid, marks, absent=False):
    return SimpleNamespace(paper_id=pid, student_id=sid, marks_obtained=marks, is_absent=absent, grade_letter=None)


class _Rows:
    def __init__(self, rows):
        self.rows = rows

    def scalars(self):
        return self.rows


class _Db:
    async def execute(self, _stmt):
        return _Rows([
            _mark(P1, S_DONE, 80), _mark(P2, S_DONE, 70),
            _mark(P1, S_FAIL, 10), _mark(P2, S_FAIL, 50),
            _mark(P1, S_HALF, 90),            # Science still to be marked
            _mark(P1, S_NONE, None),          # attendance taken, no mark yet
        ])


def test_only_a_fully_marked_student_has_a_result(monkeypatch) -> None:
    async def papers(_db, _id):
        return [_paper(P1), _paper(P2)]

    async def roster(_db, _exam):
        return [_student(S_DONE, 1), _student(S_FAIL, 2), _student(S_NONE, 3), _student(S_HALF, 4)]

    async def bands(_db, _exam):
        return []

    monkeypatch.setattr(exam_papers, "_papers", papers)
    monkeypatch.setattr(exam_papers, "_roster", roster)
    monkeypatch.setattr(exam_papers, "_bands_for", bands)
    monkeypatch.setattr(exam_papers, "_name", lambda s: s.first_name)

    out = {r.student_id: r for r in asyncio.run(exam_papers._results(_Db(), SimpleNamespace(id=uuid.uuid4())))}
    assert out[str(S_DONE)].result == "pass"
    assert out[str(S_FAIL)].result == "fail"
    assert out[str(S_NONE)].result == "pending"
    assert out[str(S_HALF)].result == "pending"
    assert not out[str(S_NONE)].passed
