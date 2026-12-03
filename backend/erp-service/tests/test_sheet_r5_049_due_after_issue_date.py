"""Principal TEST 2 BUG-049: issuing a book with today as the due date is refused.

The API refused only a date already gone, so a loan could be due the day it
was made. The due date must be after the issue date, the school's today.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from datetime import timedelta
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import library as routes  # noqa: E402
from app.school_clock import school_now  # noqa: E402
from app.schemas import LibraryIssue  # noqa: E402


class _Stop(Exception):
    """Raised once the handler is past the date check."""


class _Db:
    def __init__(self) -> None:
        self.calls = 0

    async def execute(self, *_a, **_k):
        self.calls += 1
        if self.calls == 1:
            book = types.SimpleNamespace(available_copies=1)
            return types.SimpleNamespace(scalar_one_or_none=lambda: book)
        raise _Stop


def _issue(due) -> None:
    body = LibraryIssue(book_id=str(uuid.uuid4()), student_id=str(uuid.uuid4()), due_date=due)
    asyncio.run(routes.issue_book(body, types.SimpleNamespace(), _Db()))


def test_sheet_r5_049_due_today_is_refused() -> None:
    with pytest.raises(AppError, match="after the issue date"):
        _issue(school_now().date())


def test_sheet_r5_049_due_tomorrow_goes_on() -> None:
    with pytest.raises(_Stop):
        _issue(school_now().date() + timedelta(days=1))


def test_the_issue_date_is_the_schools_day() -> None:
    import inspect

    src = inspect.getsource(routes.issue_book)
    assert "issued_on = school_now().date()" in src
    assert "issued_at=issued_on" in src
    assert "date_cls.today()" not in src
