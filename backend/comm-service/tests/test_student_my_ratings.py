"""Student BUG-008: a student's own ratings are read back, so "Rated" survives a reload."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import teacher_feedback as tf  # noqa: E402

T = uuid.uuid4()


class _Res:
    def __init__(self, rows):
        self.rows = rows

    def scalars(self):
        return self.rows


class _DB:
    def __init__(self, rows):
        self.rows, self.sql = rows, ""

    async def execute(self, stmt, *_a, **_k):
        self.sql = str(stmt)
        return _Res(self.rows)


def test_latest_rating_per_teacher_and_only_mine():
    newer = NS(teacher_id=T, rating=4, category="general", created_at=datetime(2026, 11, 16, tzinfo=UTC))
    older = NS(teacher_id=T, rating=2, category="general", created_at=datetime(2026, 11, 1, tzinfo=UTC))
    db = _DB([newer, older])
    out = asyncio.run(tf.my_feedback(principal=NS(user_id=uuid.uuid4()), db=db))
    assert out == [{"teacher_id": str(T), "rating": 4, "category": "general", "created_at": newer.created_at.isoformat()}]
    assert "submitted_by" in db.sql
