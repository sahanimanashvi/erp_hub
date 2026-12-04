"""Security regression: the AI's homework mark waits for the teacher.

The AI's mark was copied into the student-visible ``grade`` and ``feedback``
the moment it came back, and "Check all" told each student and their
guardians the score before any teacher had looked. A misread page, or a mark
the model got wrong (or was talked into), reached the family as the
teacher's result. Now the AI's reading stays in the ``ai_*`` columns as a
suggestion, and the family is told when a teacher approves a mark.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from contextlib import asynccontextmanager
from types import SimpleNamespace as NS

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402

from app import ai_grading  # noqa: E402
from app.ai_grading import Outcome  # noqa: E402
from app.models import HomeworkSubmission, HomeworkTask, Student  # noqa: E402

SCHOOL = str(uuid.uuid4())


def _task() -> HomeworkTask:
    return HomeworkTask(id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), section_id=None,
                        subject_id=None, title="Fractions", description="Simplify",
                        max_marks=20, marking_guide="", questions=[])


def _submission(task: HomeworkTask) -> HomeworkSubmission:
    return HomeworkSubmission(
        id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), task_id=task.id, student_id=uuid.uuid4(),
        content="1/2", attachments=[], answers=[], is_late=False, status="submitted",
        grade=None, feedback=None, question_marks=None,
    )


class _Result:
    def __init__(self, value):
        self.value = value

    def scalar_one_or_none(self):
        return self.value

    def first(self):
        return None


class _Db:
    def __init__(self, sub, task):
        self.sub, self.task = sub, task

    async def execute(self, stmt, *_a, **_k):
        sql = str(stmt)
        if "homework_submissions" in sql:
            return _Result(self.sub)
        if "homework_tasks" in sql:
            return _Result(self.task)
        return _Result(None)


def _sessions(db):
    @asynccontextmanager
    async def tenant_session(*_a, **_k):
        yield db
    return tenant_session


class _Reply:
    is_error = False

    def json(self):
        return {"readable": True, "marks": 17, "max_marks": 20, "confidence": "high",
                "feedback": "Well simplified.", "model": "m", "questions": []}


class _Client:
    def __init__(self, *_a, **_k):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_a):
        return False

    async def post(self, *_a, **_k):
        return _Reply()


def test_the_ai_mark_is_held_as_a_suggestion_not_published(monkeypatch):
    task = _task()
    sub = _submission(task)
    monkeypatch.setattr(ai_grading, "tenant_session", _sessions(_Db(sub, task)))
    monkeypatch.setattr(ai_grading.httpx, "AsyncClient", _Client)
    monkeypatch.setattr(ai_grading, "_token", lambda *_a, **_k: "t")
    out = asyncio.run(ai_grading.grade_submission(
        NS(ai_service_url="http://ai"), None,
        submission_id=str(sub.id), school_id=SCHOOL, actor_user_id="teacher"))
    # The suggestion, for the teacher's pile...
    assert out.status == "graded" and sub.ai_marks == 17 and sub.ai_feedback == "Well simplified."
    # ...and nothing the student or a parent can see.
    assert sub.grade is None and sub.feedback is None


@pytest.fixture
def told(monkeypatch):
    sent: list[dict] = []

    async def notify_users(_db, **kw):
        sent.append(kw)

    async def principals(*_a, **_k):
        return ["principal-user"]

    async def guardians(*_a, **_k):
        return ["guardian-user"]

    monkeypatch.setattr(ai_grading, "notify_users", notify_users)
    monkeypatch.setattr(ai_grading, "members_of_school", principals)
    monkeypatch.setattr(ai_grading, "guardians_of_student", guardians)
    return sent


def test_check_all_tells_no_student_or_parent(monkeypatch, told):
    task = _task()
    monkeypatch.setattr(ai_grading, "tenant_session", _sessions(_Db(None, task)))
    outcomes = [Outcome("s1", str(uuid.uuid4()), "graded", 17, 20, "Good"),
                Outcome("s2", str(uuid.uuid4()), "unreadable", None, None, None)]
    asyncio.run(ai_grading._report(None, school_id=SCHOOL, task_id=str(task.id),
                                   outcomes=outcomes, actor_user_id="teacher"))
    assert [n["user_ids"] for n in told] == [["principal-user"]]
    assert "waiting for the teacher" in told[0]["body"]


def _student() -> Student:
    return Student(id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), user_id=uuid.uuid4(),
                   profile={"first_name": "Asha", "last_name": "R"})


def test_an_approved_mark_reaches_the_student_and_guardians(told):
    student = _student()
    asyncio.run(ai_grading.notify_mark(None, school_id=SCHOOL, task=_task(), student=student,
                                       grade="17/20", feedback="Well simplified.",
                                       actor_user_id="teacher"))
    assert [n["user_ids"] for n in told] == [[student.user_id], ["guardian-user"]]
    assert "17/20" in told[0]["title"] and told[1]["title"] == "Fractions: Asha R scored 17/20"
    assert all(n["body"] == "Well simplified." and n["exclude"] == "teacher" for n in told)


def test_a_review_with_no_mark_tells_only_the_student(told):
    student = _student()
    asyncio.run(ai_grading.notify_mark(None, school_id=SCHOOL, task=_task(), student=student,
                                       grade=None, feedback=None, actor_user_id="teacher"))
    assert [n["user_ids"] for n in told] == [[student.user_id]]


# ---- the routes: what the student sees, and who hears of an approval -------
from app.api.routes import homework  # noqa: E402


def test_the_student_sees_the_ai_mark_only_once_a_teacher_has_reviewed():
    # Marked by the AI, not yet looked at by a teacher: nothing for the student.
    assert not homework._ai_mark_visible(NS(status="submitted", grade=None))
    assert not homework._ai_mark_visible(NS(status="submitted", grade="  "))
    # The teacher reviewed it.
    assert homework._ai_mark_visible(NS(status="reviewed", grade="17/20"))
    # Marked before this rule: the AI's mark was copied into `grade` and the
    # family has seen it, so it keeps showing (labelled as the AI's).
    assert homework._ai_mark_visible(NS(status="submitted", grade="17/20"))


def test_approving_a_mark_tells_the_student_and_guardians(monkeypatch):
    task, student = _task(), _student()
    sub = _submission(task)
    told: list[dict] = []

    class SubRepo:
        def __init__(self, _db):
            pass

        async def get(self, _id):
            return sub

        async def update(self, row, **kw):
            for k, v in kw.items():
                setattr(row, k, v)
            return row

    class TaskRepo:
        def __init__(self, _db):
            pass

        async def get(self, _id):
            return task

    class Db:
        async def execute(self, *_a, **_k):
            return _Result(student)

        async def commit(self):
            pass

    async def nothing(*_a, **_k):
        return None

    async def notify_mark(_db, **kw):
        told.append(kw)

    monkeypatch.setattr(homework, "HomeworkSubmissionRepository", SubRepo)
    monkeypatch.setattr(homework, "HomeworkRepository", TaskRepo)
    monkeypatch.setattr(homework, "assert_section_in_scope", nothing)
    monkeypatch.setattr(homework, "_recount", nothing)
    monkeypatch.setattr(homework, "_sub_out", lambda *_a, **_k: {})
    monkeypatch.setattr(homework, "active_school_id", lambda _p: SCHOOL)
    monkeypatch.setattr(homework, "notify_mark", notify_mark)

    asyncio.run(homework.review_submission(
        str(sub.id), NS(grade="17/20", feedback="Well simplified."),
        principal=NS(user_id="teacher"), db=Db()))
    assert sub.status == "reviewed" and sub.grade == "17/20"
    assert told == [dict(school_id=SCHOOL, task=task, student=student, grade="17/20",
                         feedback="Well simplified.", actor_user_id="teacher")]
