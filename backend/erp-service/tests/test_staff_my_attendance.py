"""Principal BUG-63: an employee sees their own attendance and late / early entries."""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from datetime import date
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import attendance  # noqa: E402

STAFF = str(uuid.uuid4())


class _Db:
    def __init__(self) -> None:
        self.calls = 0

    async def execute(self, *_a, **_k):
        self.calls += 1
        if self.calls == 1:
            rows = [types.SimpleNamespace(date=date(2026, 11, 3), status="late")]
        else:
            rows = [types.SimpleNamespace(data={"date": "2026-11-03", "type": "Late In", "time": "09:40", "reason": "traffic", "marked": "Late", "person_id": STAFF})]
        return types.SimpleNamespace(scalars=lambda: iter(rows))


def test_an_employee_gets_their_days_and_late_entries(monkeypatch) -> None:
    async def mine(_p, _db):
        return STAFF
    monkeypatch.setattr(attendance, "my_staff_id", mine)
    out = asyncio.run(attendance.my_staff_attendance(types.SimpleNamespace(), _Db()))
    assert out["days"] == [{"date": "2026-11-03", "status": "late"}]
    assert out["late_early"][0]["time"] == "09:40" and out["late_early"][0]["reason"] == "traffic"


def test_someone_with_no_staff_record_gets_nothing(monkeypatch) -> None:
    async def none(_p, _db):
        return None
    monkeypatch.setattr(attendance, "my_staff_id", none)
    assert asyncio.run(attendance.my_staff_attendance(types.SimpleNamespace(), _Db())) == {"days": [], "late_early": []}
