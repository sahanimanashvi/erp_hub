"""The activity log is filtered and counted by the server (BUG-018).

The Security page fetched the newest 100 rows and searched, counted and dated
only those, and the reports did the same with their date range — so anything
older than the hundredth event looked deleted. These pin the server-side search,
action and date filters, and the whole-log figures behind the page's cards.
"""

from __future__ import annotations

from datetime import date, datetime, timezone

from app.api.routes import platform
from app.models import ActivityLog
from app.repositories import ActivityLogRepository, activity_conditions
from sqlalchemy import select
from sqlalchemy.dialects import postgresql


def _sql(stmt) -> str:
    return str(stmt.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))


def _where(**kw) -> str:
    return _sql(select(ActivityLog.id).where(*activity_conditions(**kw)))


def test_no_filters_means_the_whole_log():
    assert activity_conditions() == []
    assert activity_conditions(q="   ", actions=["", " "]) == []


def test_search_covers_action_actor_and_target_case_insensitively():
    sql = _where(q="Root@X")
    for col in ("action", "actor_email", "target_type", "target_id"):
        assert f"activity_logs.{col} ILIKE" in sql


def test_search_wildcards_are_literal():
    # "100%" must find the text, not every row starting with "100".
    sql = _where(q="100%_x")
    # (literal_binds doubles each % for the DBAPI.)
    assert "'100/%%/_x'" in sql and "ESCAPE '/'" in sql


def test_action_filter_is_an_exact_list():
    sql = _where(actions=["auth.login", "auth.login_failed"])
    assert "activity_logs.action IN ('auth.login', 'auth.login_failed')" in sql


def test_dates_are_whole_utc_days_inclusive():
    sql = _where(date_from=date(2026, 11, 1), date_to=date(2026, 11, 30))
    assert "activity_logs.created_at >= '2026-11-01 00:00:00+00:00'" in sql
    # The last day is included: strictly before the following midnight.
    assert "activity_logs.created_at < '2026-12-01 00:00:00+00:00'" in sql


class _Result:
    def __init__(self, row):
        self._row = row

    def one(self):
        return self._row


class _Session:
    def __init__(self):
        self.statements = []

    async def execute(self, stmt):
        self.statements.append(stmt)
        return _Result((250, 7, 4, 3))


async def test_stats_count_the_whole_log_in_one_query():
    db = _Session()
    since = datetime(2026, 12, 1, tzinfo=timezone.utc)
    out = await ActivityLogRepository(db).stats(since=since)
    assert out == {"total": 250, "today": 7, "actors": 4, "areas": 3}
    sql = _sql(db.statements[0])
    assert "FILTER (WHERE activity_logs.created_at >=" in sql
    assert "count(distinct(activity_logs.actor_email))" in sql
    assert "count(distinct(split_part(activity_logs.action, '.', 1)))" in sql
    assert "LIMIT" not in sql


class _Repo:
    calls: list = []

    def __init__(self, _db):
        pass

    async def list_paginated(self, **kw):
        _Repo.calls.append(kw)
        return [], 1234

    async def stats(self, *, since):
        _Repo.calls.append({"since": since})
        return {"total": 1, "today": 0, "actors": 1, "areas": 1}


class _Page:
    limit, offset, page = 50, 100, 3


async def test_route_passes_the_filters_and_reports_the_matching_total(monkeypatch):
    _Repo.calls = []
    monkeypatch.setattr(platform, "ActivityLogRepository", _Repo)
    page = await platform.activity(
        pg=_Page(), q="root", action=["auth.login_failed"],
        date_from=date(2026, 11, 1), date_to=date(2026, 11, 2), db=None,
    )
    assert _Repo.calls == [{"limit": 50, "offset": 100, "q": "root", "actions": ["auth.login_failed"],
                            "date_from": date(2026, 11, 1), "date_to": date(2026, 11, 2)}]
    assert page.meta.total == 1234 and page.meta.has_next


async def test_stats_today_defaults_to_utc_midnight_and_reads_a_naive_since_as_utc(monkeypatch):
    _Repo.calls = []
    monkeypatch.setattr(platform, "ActivityLogRepository", _Repo)
    await platform.activity_stats(since=None, db=None)
    since = _Repo.calls[-1]["since"]
    assert since.tzinfo is not None and (since.hour, since.minute) == (0, 0)
    await platform.activity_stats(since=datetime(2026, 11, 30, 18, 30), db=None)
    assert _Repo.calls[-1]["since"] == datetime(2026, 11, 30, 18, 30, tzinfo=timezone.utc)
