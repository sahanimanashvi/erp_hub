"""Student BUG-007: no Change once the teacher has checked the work, or once the
due date has gone.

The first fix locked a hand-in only when it was checked AND the due date had
passed, so the re-test still found a Change button: on the due date itself,
on a task with no due date, and on work checked before it was due - where
re-submitting also wiped the teacher's grade. The rule now:

* checked by a teacher (reviewed, or given a grade) -> locked, whatever the date;
* not checked, due date passed -> locked, unless the task's final submission
  date (the late window) is later than the due date and still open.

An AI mark that no teacher has accepted is not a teacher's check.
"""

from __future__ import annotations

import asyncio
import os
import sys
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

from app.api.routes import homework as hw  # noqa: E402
from app.api.routes.homework import LOCK_MESSAGES, change_locked, teacher_checked  # noqa: E402
from app.schemas import HomeworkSubmissionCreate  # noqa: E402

DUE = date(2026, 11, 10)
BEFORE, AFTER = date(2026, 11, 8), date(2026, 11, 12)


def task(due=DUE, last=None):
    return NS(due_date=due, last_submission_date=last)


def sub(status="submitted", grade=None, ai_status=None):
    return NS(status=status, grade=grade, ai_status=ai_status)


REVIEWED = sub(status="reviewed")
GRADED = sub(grade="8/10")
OPEN = sub()


def test_bug_007_checked_work_is_locked_whatever_the_due_date():
    for when in (BEFORE, DUE, AFTER):
        assert change_locked(REVIEWED, task(), when) == "checked"
        assert change_locked(GRADED, task(), when) == "checked"
    # With no due date at all, and inside a late window too.
    assert change_locked(REVIEWED, task(due=None), AFTER) == "checked"
    assert change_locked(REVIEWED, task(last=date(2026, 11, 20)), AFTER) == "checked"


def test_bug_007_unchecked_work_can_change_up_to_and_on_the_due_date():
    assert change_locked(OPEN, task(), BEFORE) is None
    assert change_locked(OPEN, task(), DUE) is None
    assert change_locked(OPEN, task(due=None), AFTER) is None


def test_bug_007_unchecked_work_locks_once_the_due_date_has_passed():
    assert change_locked(OPEN, task(), AFTER) == "due_passed"
    # A final date on or before the due date is no late window.
    assert change_locked(OPEN, task(last=DUE), AFTER) == "due_passed"


def test_bug_007_the_late_window_still_allows_a_change():
    assert change_locked(OPEN, task(last=date(2026, 11, 20)), AFTER) is None
    assert change_locked(OPEN, task(last=date(2026, 11, 11)), AFTER) == "due_passed"


def test_bug_007_nothing_handed_in_is_not_locked_by_this_rule():
    assert change_locked(None, task(), AFTER) is None


def test_bug_007_an_ai_mark_alone_is_not_a_teachers_check():
    ai = sub(grade="7/10", ai_status="graded")
    assert not teacher_checked(ai)
    assert change_locked(ai, task(), BEFORE) is None
    assert teacher_checked(sub(status="reviewed", grade="7/10", ai_status="graded"))
    assert not teacher_checked(sub(grade="  "))


def test_bug_007_the_card_messages():
    assert LOCK_MESSAGES == {
        "checked": "Checked by your teacher. It can no longer be changed.",
        "due_passed": "The due date has passed.",
    }


# ---- the API refuses, and the teacher's grade survives ----------------------

class _Result:
    def __init__(self, value):
        self.value = value

    def scalar_one_or_none(self):
        return self.value


class _Db:
    def __init__(self, existing):
        self.existing = existing

    async def execute(self, *_a, **_k):
        return _Result(self.existing)

    async def flush(self):  # pragma: no cover - reached only if the lock fails
        raise AssertionError("the hand-in was rewritten")


def _submit(monkeypatch, existing, today, *, due=DUE, last=None):
    student = NS(id="stu-1", section_id="sec-1")
    the_task = NS(
        id="task-1", section_id="sec-1", publish_status="published", allow_upload=True,
        due_date=due, last_submission_date=last, questions=[],
    )

    async def student_of(_db, _p):
        return student

    class Repo:
        def __init__(self, _db):
            pass

        async def get(self, _id):
            return the_task

    class Today(date):
        @classmethod
        def today(cls):
            return today

    monkeypatch.setattr(hw, "_student_of", student_of)
    monkeypatch.setattr(hw, "HomeworkRepository", Repo)
    monkeypatch.setattr(hw, "date_cls", Today)
    return asyncio.run(hw.submit_homework(
        "task-1", HomeworkSubmissionCreate(content="new answer"), background=None,
        principal=NS(user_id="u-1"), db=_Db(existing),
    ))


def test_bug_007_resubmitting_checked_work_before_the_due_date_is_refused(monkeypatch):
    existing = NS(status="reviewed", grade="9/10", feedback="Good", ai_status=None, content="old")
    with pytest.raises(AppError, match="Checked by your teacher"):
        _submit(monkeypatch, existing, BEFORE)
    assert existing.grade == "9/10" and existing.status == "reviewed" and existing.content == "old"


def test_bug_007_resubmitting_after_the_due_date_is_refused(monkeypatch):
    existing = NS(status="submitted", grade=None, feedback=None, ai_status=None, content="old")
    with pytest.raises(AppError, match="due date has passed"):
        _submit(monkeypatch, existing, AFTER)
    assert existing.content == "old"
