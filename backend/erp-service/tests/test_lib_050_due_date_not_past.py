"""LIB-050: a book cannot be issued with a due date already gone.

The API took any date, so a loan could be overdue, and fining, from the moment
it was made.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from datetime import date, timedelta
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


def _issue(due: date | None) -> None:
    body = LibraryIssue(book_id=str(uuid.uuid4()), student_id=str(uuid.uuid4()), due_date=due)
    asyncio.run(routes.issue_book(body, types.SimpleNamespace(), _Db()))


# The school's day, which the route reads (Principal TEST 2 BUG-049 moved it off UTC).
TODAY = school_now().date()


def test_lib_050_yesterday_is_refused() -> None:
    with pytest.raises(AppError, match="after the issue date"):
        _issue(TODAY - timedelta(days=1))


# Principal TEST 2 BUG-049: a loan due the day it is issued is refused too
# (test_sheet_r5_049_due_after_issue_date.py); tomorrow is the first due date.
@pytest.mark.parametrize("due", [TODAY + timedelta(days=1), TODAY + timedelta(days=7), None])
def test_lib_050_a_later_date_or_no_date_goes_on(due: date | None) -> None:
    with pytest.raises(_Stop):
        _issue(due)
