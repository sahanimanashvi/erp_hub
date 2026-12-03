"""Principal BUG-028: a second session of the same name is refused by name.

The unique key refused it anyway, but as a bare IntegrityError, so Add Session
said only "This record conflicts with an existing one".
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from datetime import date
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import academics  # noqa: E402
from app.schemas import AcademicYearCreate  # noqa: E402


class _Past(Exception):
    pass


class _Db:
    """First query is the name check: answers `clash`; the next one stops."""

    def __init__(self, clash: str | None) -> None:
        self.clash = clash
        self.calls = 0

    async def execute(self, *_a, **_k):
        self.calls += 1
        if self.calls == 1:
            found = self.clash
            return types.SimpleNamespace(scalars=lambda: types.SimpleNamespace(first=lambda: found))
        raise _Past


def _create(clash: str | None) -> None:
    body = AcademicYearCreate(name="2026-2027", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31))
    principal = types.SimpleNamespace(user_id=uuid.uuid4(), school_id=uuid.uuid4())
    asyncio.run(academics.create_year(body, principal, _Db(clash)))


def test_a_session_name_already_taken_is_refused_by_name() -> None:
    with pytest.raises(AppError, match="already a session called"):
        _create("2026-2027")


def test_a_new_name_goes_on() -> None:
    with pytest.raises(_Past):
        _create(None)
