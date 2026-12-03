"""PAI-006 — the Parent Assistant's homework due matches the Assignments page.

Asked what homework was due, the assistant listed work the child had already handed
in and left out two overdue tasks the Assignments page showed: its list ignored
submissions and kept only the 15 most recently assigned. It also read drafts, which
a parent must not see.

Database-free, as the whole erp-backend CI job is.
"""

from __future__ import annotations

import asyncio
import os
import sys
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import assistant  # noqa: E402

SQL = assistant._HOMEWORK_SQL
TODAY = date.today()


class _Db:
    def __init__(self, rows):
        self.rows = rows
        self.params = None

    async def execute(self, _stmt, params):
        self.params = params
        return SimpleNamespace(all=lambda: self.rows)


def _task(title, due, submitted=False):
    return SimpleNamespace(
        title=title, due_date=due, task_type="homework", subject="Maths",
        submitted_at=TODAY if submitted else None,
    )


def _ask(rows, student_id="kid"):
    db = _Db(rows)
    return asyncio.run(assistant._homework_for(db, "5-A", student_id)), db


def test_pai_006_submitted_work_is_not_listed_as_due():
    answer, _ = _ask([_task("AS Algebra 1", TODAY + timedelta(days=3), submitted=True), _task("Fractions 1", TODAY + timedelta(days=3))])
    assert "AS Algebra 1" not in answer
    assert "Fractions 1" in answer


def test_pai_006_overdue_work_is_listed_and_flagged():
    answer, _ = _ask([_task("QA HW 5A Overdue", TODAY - timedelta(days=11))])
    assert "QA HW 5A Overdue [Maths]" in answer
    assert "(overdue)" in answer


def test_pai_006_the_counts_are_the_pages():
    rows = [
        _task("Late", TODAY - timedelta(days=2)),
        _task("Soon", TODAY + timedelta(days=2)),
        _task("No date", None),
        _task("Done", TODAY - timedelta(days=9), submitted=True),
    ]
    answer, _ = _ask(rows)
    assert "(2 to do, 1 overdue, 1 already submitted and not listed)" in answer


def test_pai_006_all_submitted_says_nothing_is_due():
    answer, _ = _ask([_task("Done", TODAY, submitted=True)])
    assert answer == "Nothing is due: all 1 assignment(s) have been submitted."


def test_pai_006_the_submission_looked_at_is_this_childs():
    _, db = _ask([], student_id="kid-1")
    assert db.params == {"sec": "5-A", "child": "kid-1"}
    assert "hs.student_id = :child" in SQL


def test_pai_006_no_draft_and_no_cut_off():
    assert "h.publish_status <> 'draft'" in SQL
    assert "LIMIT" not in SQL
