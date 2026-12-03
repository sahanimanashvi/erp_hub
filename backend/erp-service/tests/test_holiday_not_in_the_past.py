"""Principal BUG-030: a holiday cannot be added, or moved, to a day already gone.

The date picker took any date and so did the API. An edit that keeps a past
holiday's own date (a rename, a new description) still goes through.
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

from app.api.routes import holidays  # noqa: E402
from app.school_clock import school_now  # noqa: E402
from app.schemas import HolidayIn, HolidayUpdate  # noqa: E402

TODAY = school_now().date()


class _Past(Exception):
    """Raised once the handler reaches the database."""


class _Db:
    def __init__(self, row=None) -> None:
        self.row = row

    async def execute(self, *_a, **_k):
        if self.row is not None:
            row, self.row = self.row, None
            return types.SimpleNamespace(scalar_one_or_none=lambda: row)
        raise _Past


def _create(day) -> None:
    body = HolidayIn(name="Founders' Day", date=day)
    principal = types.SimpleNamespace(user_id=uuid.uuid4(), school_id=uuid.uuid4())
    asyncio.run(holidays.create_holiday(body, False, principal, _Db()))


def test_yesterday_is_refused() -> None:
    with pytest.raises(AppError, match="past"):
        _create(TODAY - timedelta(days=1))


@pytest.mark.parametrize("day", [TODAY, TODAY + timedelta(days=30)])
def test_today_or_later_goes_on(day) -> None:
    with pytest.raises(_Past):
        _create(day)


def _row(start):
    return types.SimpleNamespace(
        id=uuid.uuid4(), school_id=uuid.uuid4(),
        data={"name": "Old", "date": start.isoformat(), "end_date": start.isoformat(), "type": "", "description": ""},
    )


def _update(row, body: HolidayUpdate) -> None:
    asyncio.run(holidays.update_holiday(row.id, body, False, types.SimpleNamespace(), _Db(row)))


def test_moving_a_holiday_into_the_past_is_refused() -> None:
    with pytest.raises(AppError, match="past"):
        _update(_row(TODAY + timedelta(days=5)), HolidayUpdate(date=TODAY - timedelta(days=2)))


def test_renaming_a_past_holiday_keeps_working() -> None:
    past = TODAY - timedelta(days=40)
    with pytest.raises(_Past):
        _update(_row(past), HolidayUpdate(name="Renamed", date=past))
