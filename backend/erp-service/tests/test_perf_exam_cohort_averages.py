"""The dashboard's formal-exam averages come from one grouped query.

GET /api/erp/exams/performance built every published exam's full result sheet
(papers, roster, grade bands, marks, a row per student per subject) to average
one column: 4-6 queries an exam, ~450 for the demo school's 140 exams, 1.6-2.5s
of the single backend worker on every principal dashboard. ``_cohort_averages``
reads the per-student totals in one query and keeps ``_results``'s arithmetic.

The unit tests pin that arithmetic against a fake session. The live test (set
SKOLAR_LIVE_DB_URL to a LOCAL database) compares the new figures with the old
per-exam computation for every school, exam by exam.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from decimal import Decimal
from types import SimpleNamespace

import pytest

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes.exam_papers import _cohort_averages, _results  # noqa: E402
from app.schemas import ExamPerformance  # noqa: E402


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _FakeDb:
    """Answers the one grouped query with (exam_id, total, total_max, scored) rows."""

    def __init__(self, rows):
        self.rows = rows
        self.statements = []

    async def execute(self, stmt):
        self.statements.append(stmt)
        return _Rows(self.rows)


def _exam(name):
    return SimpleNamespace(id=uuid.uuid4(), name=name)


def _run(db, exams):
    return asyncio.run(_cohort_averages(db, exams))


def test_no_exams_asks_nothing():
    db = _FakeDb([])
    assert _run(db, []) == []
    assert db.statements == []


def test_averages_follow_the_result_sheet_rules():
    term, unit, empty = _exam("Term 1"), _exam("Unit Test"), _exam("Not marked")
    rows = [
        (term.id, Decimal("45"), Decimal("50"), 1),   # 90%
        (term.id, Decimal("0"), Decimal("100"), 1),   # absent: 0 out of the paper's max
        (term.id, Decimal("0"), Decimal("0"), 0),     # nothing scored: no percentage at all
        (unit.id, Decimal("1"), Decimal("3"), 1),     # 33.33 (rounded per student first)
        (unit.id, Decimal("2"), Decimal("3"), 1),     # 66.67
    ]
    out = _run(_FakeDb(rows), [term, unit, empty])
    assert out == [
        ExamPerformance(title="Term 1", avg_pct=45.0, results=2),
        ExamPerformance(title="Unit Test", avg_pct=50.0, results=2),
    ]


def test_order_is_the_exams_order_not_the_querys():
    a, b = _exam("A"), _exam("B")
    rows = [(b.id, Decimal("10"), Decimal("10"), 1), (a.id, Decimal("5"), Decimal("10"), 1)]
    assert [p.title for p in _run(_FakeDb(rows), [a, b])] == ["A", "B"]


def test_a_zero_maximum_is_no_percentage():
    exam = _exam("Zero max")
    assert _run(_FakeDb([(exam.id, Decimal("0"), Decimal("0"), 2)]), [exam]) == []


def test_one_grouped_query_limited_to_the_roster():
    db = _FakeDb([])
    _run(db, [_exam("X")])
    assert len(db.statements) == 1
    sql = str(db.statements[0].compile()).lower()
    assert "group by exam_papers.exam_id, exam_marks.student_id" in sql
    # The roster: the exam's section, or every section of its class.
    assert "students.section_id = erp_exams.section_id" in sql
    assert "sections.class_id = erp_exams.class_id" in sql


# ---------------------------------------------------------------------------
# Live: the old per-exam computation and the new query agree, exam by exam.
# ---------------------------------------------------------------------------

LIVE_DB = os.environ.get("SKOLAR_LIVE_DB_URL")


async def _old_way(db, exams):
    out = []
    for exam in exams:
        rows = [r for r in await _results(db, exam) if r.percentage is not None]
        if rows:
            out.append(ExamPerformance(
                title=exam.name,
                avg_pct=round(sum(r.percentage or 0 for r in rows) / len(rows), 1),
                results=len(rows),
            ))
    return out


@pytest.mark.skipif(not LIVE_DB, reason="set SKOLAR_LIVE_DB_URL to a LOCAL database")
def test_live_matches_the_per_exam_result_sheets():
    from skolar_common.database import tenant_session
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models import Exam

    async def check():
        engine = create_async_engine(LIVE_DB)
        factory = async_sessionmaker(engine, expire_on_commit=False)
        published = Exam.result_status == "published"
        try:
            async with tenant_session(factory, school_id=None, user_id=None, bypass_rls=True) as db:
                found = await db.execute(select(Exam.school_id).where(published).distinct())
                schools = list(found.scalars())
            if not schools:
                pytest.skip("no published exams in this database")
            for school in schools:
                async with tenant_session(factory, school_id=school, user_id=None) as db:
                    exams = list((await db.execute(
                        select(Exam).where(published).order_by(Exam.start_date.desc())
                    )).scalars())
                    assert await _cohort_averages(db, exams) == await _old_way(db, exams), school
        finally:
            await engine.dispose()

    asyncio.run(check())
