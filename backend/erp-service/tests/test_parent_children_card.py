"""Parent BUG-013: a child's card names the class teacher, read from the section."""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path
from types import SimpleNamespace

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.people import _class_teacher  # noqa: E402
from app.schemas import StudentOut  # noqa: E402


class _DB:
    def __init__(self, row):
        self.row, self.sql = row, ""

    async def execute(self, stmt, params=None):
        self.sql = str(stmt)
        row = self.row
        return SimpleNamespace(first=lambda: row)


def test_the_class_teacher_travels_with_the_child():
    assert {"class_teacher", "class_teacher_user_id"} <= set(StudentOut.model_fields)
    db = _DB(SimpleNamespace(first_name="Puja", last_name="Bansal", user_id="u-1"))
    assert asyncio.run(_class_teacher(db, "sec-1")) == ("Puja Bansal", "u-1")
    assert "class_teacher_id" in db.sql


def test_no_section_or_no_teacher():
    assert asyncio.run(_class_teacher(_DB(None), None)) == (None, None)
    assert asyncio.run(_class_teacher(_DB(None), "sec-1")) == (None, None)
