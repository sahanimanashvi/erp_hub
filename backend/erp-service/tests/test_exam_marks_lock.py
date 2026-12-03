"""Principal BUG-112: an exam with no marks entered cannot be locked."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import exam_papers  # noqa: E402


def _setup(monkeypatch, *, marked: bool):
    exam = SimpleNamespace(id=uuid.uuid4(), name="Half-Yearly", marks_locked_at=None, marks_locked_by=None)

    async def get(_db, _id):
        return exam

    async def has(_db, _exam):
        return marked

    async def audit(*_a, **_k):
        return None

    monkeypatch.setattr(exam_papers, "_exam_or_404", get)
    monkeypatch.setattr(exam_papers, "has_marks", has)
    monkeypatch.setattr(exam_papers, "record_audit", audit)
    monkeypatch.setattr(exam_papers, "active_school_id", lambda _p: uuid.uuid4())
    return exam


PRINCIPAL = SimpleNamespace(user_id=str(uuid.uuid4()))


def test_an_unmarked_exam_is_not_locked(monkeypatch) -> None:
    exam = _setup(monkeypatch, marked=False)
    with pytest.raises(AppError, match="nothing to lock"):
        asyncio.run(exam_papers.lock_marks(str(exam.id), PRINCIPAL, None))
    assert exam.marks_locked_at is None


def test_a_marked_exam_locks(monkeypatch) -> None:
    exam = _setup(monkeypatch, marked=True)
    out = asyncio.run(exam_papers.lock_marks(str(exam.id), PRINCIPAL, None))
    assert exam.marks_locked_at is not None and out["marks_locked_at"]
