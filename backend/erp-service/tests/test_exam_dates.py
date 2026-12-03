"""Principal BUG-79, BUG-80: exam and paper dates.

- An exam starts today or later and does not share a day with another exam of
  the same class.
- A paper is not set in the past, on a Sunday, or on a holiday.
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

from app.api.routes import exam_papers, exams  # noqa: E402
from app.school_clock import school_now  # noqa: E402
from app.schemas import ExamPaperIn  # noqa: E402

TODAY = school_now().date()


def _next(weekday: int, after: date = TODAY) -> date:
    d = after + timedelta(days=1)
    while d.weekday() != weekday:
        d += timedelta(days=1)
    return d


@pytest.fixture
def cohort(monkeypatch):
    holder: dict = {"others": []}

    async def fake(_db, _probe):
        return holder["others"]
    monkeypatch.setattr(exams, "cohort_exams", fake)
    return holder


def _run(start, end, **kw):
    return asyncio.run(exams.check_exam_dates(None, start=start, end=end, section_id=None, class_id=uuid.uuid4(), **kw))


def test_a_new_exam_cannot_start_in_the_past(cohort) -> None:
    with pytest.raises(AppError, match="past"):
        _run(TODAY - timedelta(days=1), TODAY + timedelta(days=2))


def test_an_exam_on_another_exams_day_for_the_same_class_is_refused(cohort) -> None:
    start = TODAY + timedelta(days=10)
    cohort["others"] = [types.SimpleNamespace(name="Unit Test 2", start_date=start, end_date=start)]
    with pytest.raises(AppError, match="Unit Test 2"):
        _run(start, start + timedelta(days=3))


def test_separate_days_and_an_unmoved_past_start_go_through(cohort) -> None:
    start = TODAY + timedelta(days=10)
    cohort["others"] = [types.SimpleNamespace(name="Unit Test 2", start_date=start - timedelta(days=5), end_date=start - timedelta(days=4))]
    _run(start, start + timedelta(days=3))
    _run(TODAY - timedelta(days=3), TODAY + timedelta(days=1), check_past=False)


def _papers(monkeypatch, day, holidays=None):
    async def closed(_db):
        return holidays or {}
    monkeypatch.setattr(exam_papers, "holiday_names_by_day", closed)
    return asyncio.run(exam_papers.check_paper_days(None, [ExamPaperIn(subject_name="Maths", paper_date=day)]))


def test_a_paper_on_sunday_is_refused(monkeypatch) -> None:
    with pytest.raises(AppError, match="Sunday"):
        _papers(monkeypatch, _next(6))


def test_a_paper_in_the_past_is_refused(monkeypatch) -> None:
    with pytest.raises(AppError, match="has passed"):
        _papers(monkeypatch, TODAY - timedelta(days=2))


def test_a_paper_on_a_holiday_is_refused(monkeypatch) -> None:
    day = _next(1)
    with pytest.raises(AppError, match="Diwali"):
        _papers(monkeypatch, day, {day: "Diwali"})


def test_a_paper_on_a_school_day_goes_through(monkeypatch) -> None:
    _papers(monkeypatch, _next(2))


# ---- Principal BUG-90: a new exam is not filed under an ended session ----

class _Db:
    def __init__(self, year):
        self.year = year

    async def get(self, _model, _id):
        return self.year


def _year(*, current: bool, end: date | None):
    return types.SimpleNamespace(name="2025-2026", is_current=current, end_date=end)


def test_an_ended_session_takes_no_new_exam() -> None:
    with pytest.raises(AppError, match="has ended"):
        asyncio.run(exams.check_session_open(_Db(_year(current=False, end=TODAY - timedelta(days=1))), str(uuid.uuid4())))


@pytest.mark.parametrize("year", [
    _year(current=True, end=TODAY - timedelta(days=5)),   # still marked current
    _year(current=False, end=TODAY + timedelta(days=30)),  # next session
    _year(current=False, end=None),
])
def test_the_current_or_a_coming_session_does(year) -> None:
    asyncio.run(exams.check_session_open(_Db(year), str(uuid.uuid4())))


def test_an_unknown_session_is_refused() -> None:
    with pytest.raises(AppError, match="does not exist"):
        asyncio.run(exams.check_session_open(_Db(None), "not-a-uuid"))
