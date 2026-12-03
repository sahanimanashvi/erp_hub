"""Principal BUG-115: recorded awards reach the student and their guardians."""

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

from app.api.routes import exam_tools  # noqa: E402

A, B = str(uuid.uuid4()), str(uuid.uuid4())


class _Rows:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return self.rows


class _Db:
    async def execute(self, _stmt, _params):
        # A has a login and a guardian; B has no one who can sign in.
        return _Rows([SimpleNamespace(sid=A, uid="u-student"), SimpleNamespace(sid=A, uid="u-mother")])


def test_each_awarded_student_and_guardian_is_told(monkeypatch) -> None:
    sent: list[dict] = []

    async def fake_notify(_db, **kw):
        sent.append(kw)
        return len(list(kw["user_ids"]))

    monkeypatch.setattr(exam_tools, "notify_users", fake_notify)
    awards = [
        {"student_id": A, "title": "1st in Class 8, Half-Yearly"},
        {"student_id": A, "title": "Topper in Maths, Half-Yearly"},
        {"student_id": B, "title": "Distinction, Half-Yearly"},
    ]
    n = asyncio.run(exam_tools._tell_families(_Db(), uuid.uuid4(), awards))
    assert n == 2 and len(sent) == 1
    assert sorted(sent[0]["user_ids"]) == ["u-mother", "u-student"]
    assert sent[0]["title"] == "Award: 1st in Class 8, Half-Yearly and 1 more"
    assert "Topper in Maths" in sent[0]["body"]
