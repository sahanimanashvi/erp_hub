"""Parent BUG-101: a "School Function" on the holiday list is a day of school."""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import holidays  # noqa: E402


def _row(name, kind, day):
    return NS(id="x", module="holidays", data={"name": name, "type": kind, "date": day})


def test_a_function_does_not_close_the_school(monkeypatch):
    rows = [_row("Diwali Function", "School Function", "2026-11-07"), _row("Diwali", "Public Holiday", "2026-11-09")]

    async def fake_rows(_db):
        return rows

    monkeypatch.setattr(holidays, "_holiday_rows", fake_rows)
    closed = asyncio.run(holidays.holiday_names_by_day(None))
    assert [d.isoformat() for d in closed] == ["2026-11-09"]
    assert holidays.closes_school("Vacation") and not holidays.closes_school(" school function ")
