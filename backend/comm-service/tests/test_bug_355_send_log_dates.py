"""Principal BUG-355: the Recent sends log on the communication screens filters
by a From-To range of days, and refuses a range that cannot be meant (From after
To, or a day still to come) with a reason instead of an empty list."""

from __future__ import annotations

import asyncio
import os
from datetime import UTC, date, datetime

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common.exceptions import ValidationError  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402

from app.api.routes import outbound  # noqa: E402
from app.api.routes.outbound import sent_between  # noqa: E402

TODAY = date(2026, 11, 18)


def test_no_dates_means_no_bounds():
    assert sent_between(None, None, TODAY) == (None, None)


def test_a_day_runs_midnight_to_midnight_on_the_school_clock(monkeypatch):
    monkeypatch.setenv("SCHOOL_TIMEZONE", "Asia/Kolkata")
    start, end = sent_between(date(2026, 11, 5), date(2026, 11, 5), TODAY)
    # 00:00 IST on the 5th is 18:30 UTC on the 4th; the To day is inclusive.
    assert start == datetime(2026, 11, 4, 18, 30, tzinfo=UTC)
    assert end == datetime(2026, 11, 5, 18, 30, tzinfo=UTC)


def test_only_one_end_may_be_given(monkeypatch):
    monkeypatch.setenv("SCHOOL_TIMEZONE", "UTC")
    assert sent_between(date(2026, 11, 1), None, TODAY) == (datetime(2026, 11, 1, tzinfo=UTC), None)
    assert sent_between(None, date(2026, 11, 1), TODAY) == (None, datetime(2026, 11, 2, tzinfo=UTC))


def test_today_is_allowed_at_both_ends():
    start, end = sent_between(TODAY, TODAY, TODAY)
    assert start is not None and end is not None and start < end


@pytest.mark.parametrize(
    ("date_from", "date_to", "message"),
    [
        (date(2026, 11, 10), date(2026, 11, 2), "The From date cannot be after the To date."),
        (date(2026, 11, 19), None, "The From date cannot be in the future."),
        (None, date(2026, 12, 1), "The To date cannot be in the future."),
        (date(2026, 11, 1), date(2026, 11, 30), "The To date cannot be in the future."),
    ],
)
def test_a_range_that_cannot_be_meant_is_refused(date_from, date_to, message):
    with pytest.raises(ValidationError) as e:
        sent_between(date_from, date_to, TODAY)
    assert message in str(e.value.message if hasattr(e.value, "message") else e.value)


class _Scalars:
    def __init__(self, rows):
        self.rows = rows

    def scalars(self):
        return self

    def all(self):
        return self.rows

    def __iter__(self):
        return iter(self.rows)


class _DB:
    def __init__(self):
        self.sql: list[str] = []

    async def execute(self, stmt, params=None):
        self.sql.append(str(stmt.compile(compile_kwargs={"literal_binds": False})))
        return _Scalars([])


def test_the_list_filters_on_when_it_was_sent():
    db = _DB()

    asyncio.run(outbound.list_messages(channel="sms", date_from=date(2026, 11, 1), date_to=date(2026, 11, 3),
                                       pg=PaginationParams(limit=100, offset=0), _=None, db=db))
    first = db.sql[0]
    assert "outbound_messages.channel = " in first
    assert "outbound_messages.created_at >= " in first
    assert "outbound_messages.created_at < " in first


def test_the_list_without_dates_is_unchanged():
    db = _DB()

    asyncio.run(outbound.list_messages(channel="sms", date_from=None, date_to=None, pg=PaginationParams(limit=100, offset=0), _=None, db=db))
    assert "created_at >=" not in db.sql[0] and "created_at <" not in db.sql[0]
