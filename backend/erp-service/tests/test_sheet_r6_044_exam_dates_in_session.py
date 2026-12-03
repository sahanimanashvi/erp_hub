"""Principal TEST 2 BUG-044 (re-test): an exam date after the exam's session saved.

#1096 closed the first two halves of the row (more papers than the class has
subjects, the same subject twice). The third was left: Manage Exam's Start / End
and every paper on the datesheet took any date, so a paper a year after the
session had ended saved and the exam sat outside the session it is filed under.
Now each date is held inside the session (its own, else its class's), on create,
on an edit that moves a date, and on the datesheet for a new or moved paper.
"""

from __future__ import annotations

import asyncio
import inspect
import os
import sys
import uuid
from datetime import date
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import exam_papers, exams  # noqa: E402
from app.api.routes.exam_papers import check_in_session, session_window_problem  # noqa: E402

YEAR = NS(name="2026-2027", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31))


def test_sheet_r6_044_a_date_after_the_session_ends_is_refused() -> None:
    problem = session_window_problem(YEAR, [("Maths", date(2027, 4, 5))])
    assert problem and "after the 2026-2027 session ends (31 Mar 2027)" in problem and problem.startswith("Maths:")


def test_sheet_r6_044_a_date_before_the_session_starts_is_refused() -> None:
    problem = session_window_problem(YEAR, [("Start date", date(2026, 3, 30))])
    assert problem and "before the 2026-2027 session starts (01 Apr 2026)" in problem


def test_dates_inside_the_session_and_its_edges_pass() -> None:
    dated = [("Start date", date(2026, 4, 1)), ("End date", date(2027, 3, 31)), ("Maths", date(2026, 11, 30)), ("Art", None)]
    assert session_window_problem(YEAR, dated) is None


def test_a_session_without_dates_or_no_session_holds_nothing_back() -> None:
    assert session_window_problem(None, [("Maths", date(2030, 1, 1))]) is None
    assert session_window_problem(NS(name="Old", start_date=None, end_date=None), [("Maths", date(2030, 1, 1))]) is None


class _Db:
    """The two reads check_in_session makes: the class's session, then the session."""

    def __init__(self, class_year=None, year=YEAR):
        self.class_year, self.year, self.got = class_year, year, []

    async def scalar(self, _stmt):
        return self.class_year

    async def get(self, _model, ident):
        self.got.append(ident)
        return self.year


def test_sheet_r6_044_the_api_refuses_it_using_the_class_session_when_the_exam_has_none() -> None:
    year_id = uuid.uuid4()
    db = _Db(class_year=year_id)
    with pytest.raises(AppError) as err:
        asyncio.run(check_in_session(db, [("Maths", date(2028, 1, 10))], academic_year_id=None, class_id=uuid.uuid4()))
    assert "after the 2026-2027 session ends" in str(err.value.message if hasattr(err.value, "message") else err.value)
    assert db.got == [year_id]


def test_no_dates_means_no_lookup() -> None:
    db = _Db()
    asyncio.run(check_in_session(db, [("Maths", None)], academic_year_id=uuid.uuid4()))
    assert db.got == []


def test_every_way_in_runs_the_check() -> None:
    save = inspect.getsource(exam_papers.save_papers)
    # Only a new or moved paper, like the day rules beside it.
    assert "await check_paper_days(db, moved)" in save
    assert "for p in moved]" in save and "check_in_session(" in save
    create = inspect.getsource(exams.create_exam)
    assert "check_in_session(" in create and '("Start date", body.start_date), ("End date", body.end_date)' in create
    update = inspect.getsource(exams.update_exam)
    assert "check_in_session(" in update and "sent[k] != getattr(row, k)" in update
