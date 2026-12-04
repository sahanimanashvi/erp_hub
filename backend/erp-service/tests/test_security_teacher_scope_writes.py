"""Security regressions: teacher writes held to the teacher's own classes, and
family lists held to the family's own sections.

Each of these answered a teacher's call for any class in the school:

* PATCH /student-leave/{id} (decide) and GET /student-leave;
* PUT /student-ratings, GET /student-ratings and /student-ratings/section/{id};
* PUT /report-cards/{section_id} (release or withdraw a section's cards);
* PATCH /online-classes/{id} re-pointing a class at another section;
* POST /ptm/meetings with a guardian_id who is not the student's guardian;
* POST /homework/{id}/ai-check and /homework/submissions/{id}/ai-grade.

And two lists gave students and parents the whole school, drafts included:
GET /homework and GET /online-exams (with /online-exams/summary).
"""
from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.exam_papers as ep  # noqa: E402
import app.api.routes.homework as hw  # noqa: E402
import app.api.routes.online_classes as oc  # noqa: E402
import app.api.routes.online_exams as ox  # noqa: E402
import app.api.routes.ptm as ptm  # noqa: E402
import app.api.routes.report_cards as rc  # noqa: E402
import app.api.routes.student_leave as sl  # noqa: E402
import app.api.routes.student_ratings as rt  # noqa: E402
from app.schemas import (  # noqa: E402
    OnlineClassUpdate,
    PtmMeetingCreate,
    ReportCardPublicationIn,
    StudentLeaveDecision,
    StudentRatingIn,
    StudentRatingSave,
)
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())
MINE, OTHER = str(uuid.uuid4()), str(uuid.uuid4())
MY_PUPIL, THEIR_PUPIL = str(uuid.uuid4()), str(uuid.uuid4())
SECTION_OF = {MY_PUPIL: MINE, THEIR_PUPIL: OTHER}


class _Result:
    def __init__(self, rows=()):
        self._rows = list(rows)

    def all(self):
        return self._rows

    def first(self):
        return self._rows[0] if self._rows else None

    def scalars(self):
        return iter(self._rows)

    def scalar_one_or_none(self):
        return self._rows[0] if self._rows else None


class _DB:
    """Answers teacher_scope's pupil lookup; ``found`` answers the route's own
    row lookup (by table name); everything else is empty."""

    def __init__(self, **found):
        self.found = found
        self.statements: list = []
        self.commits = 0

    async def execute(self, stmt, params=None, *a, **k):
        sql = str(stmt)
        self.statements.append(stmt)
        if "FROM students WHERE id = :sid" in sql:
            sec = SECTION_OF.get(str(params["sid"]))
            return _Result([SimpleNamespace(section_id=sec)] if sec else [])
        for table, row in self.found.items():
            if f"FROM {table}" in sql:
                return _Result([row])
        return _Result()

    async def scalar(self, stmt, *a, **k):
        self.statements.append(stmt)
        return 0

    async def flush(self):
        pass

    async def commit(self):
        self.commits += 1


def _who(role):
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role)


@pytest.fixture(autouse=True)
def teaches_mine(monkeypatch):
    async def mine(principal, db):
        return {MINE} if principal.role is Role.TEACHER else None

    monkeypatch.setattr("skolar_common.teacher_scope.my_section_ids", mine)
    for module in (sl, hw):
        monkeypatch.setattr(module, "my_section_ids", mine, raising=False)


# ---- student leave ------------------------------------------------------------

def test_a_teacher_cannot_decide_another_classs_leave() -> None:
    row = SimpleNamespace(id=uuid.uuid4(), student_id=uuid.UUID(THEIR_PUPIL), status="pending")
    db = _DB(student_leave_requests=row)
    with pytest.raises(ForbiddenError):
        asyncio.run(sl.decide(str(row.id), StudentLeaveDecision(status="approved"), _who(Role.TEACHER), db))
    assert row.status == "pending" and db.commits == 0


def test_a_teachers_leave_list_is_their_pupils_only() -> None:
    db = _DB()
    asyncio.run(sl.list_requests(None, _who(Role.TEACHER), db))
    assert "students.section_id IN" in str(db.statements[0])


# ---- ratings, report cards, online classes --------------------------------------

def test_a_teacher_cannot_rate_a_pupil_they_do_not_teach() -> None:
    body = StudentRatingSave(ratings=[StudentRatingIn(student_id=THEIR_PUPIL, category="behaviour", rating=1)])
    db = _DB()
    with pytest.raises(ForbiddenError):
        asyncio.run(rt.save_ratings(body, _who(Role.TEACHER), db))
    assert db.commits == 0


def test_a_teacher_cannot_read_another_sections_rating_cards() -> None:
    with pytest.raises(ForbiddenError):
        asyncio.run(rt.section_cards(OTHER, _who(Role.TEACHER), _DB()))
    with pytest.raises(ForbiddenError):
        asyncio.run(rt.student_card(THEIR_PUPIL, _who(Role.TEACHER), _DB()))


def test_a_teacher_cannot_release_another_sections_report_cards() -> None:
    db = _DB()
    with pytest.raises(ForbiddenError):
        asyncio.run(rc.set_publication(OTHER, ReportCardPublicationIn(term="Term 1"), _who(Role.TEACHER), db))
    assert db.commits == 0


def test_a_teacher_cannot_move_their_online_class_to_another_section() -> None:
    teacher = _who(Role.TEACHER)
    row = SimpleNamespace(id=uuid.uuid4(), created_by=teacher.user_id, section_id=uuid.UUID(MINE))
    db = _DB(online_classes=row)
    with pytest.raises(ForbiddenError):
        asyncio.run(oc.update_online_class(str(row.id), OnlineClassUpdate(section_id=OTHER), teacher, db))
    assert str(row.section_id) == MINE


# ---- parent-teacher meetings --------------------------------------------------

def test_a_meeting_is_booked_only_with_the_students_own_guardian() -> None:
    body = PtmMeetingCreate(
        title="Progress", scheduled_at=datetime.now(UTC) + timedelta(days=3),
        student_id=MY_PUPIL, guardian_id=str(uuid.uuid4()),
    )
    db = _DB()  # no student_guardians link for that parent
    with pytest.raises(ForbiddenError):
        asyncio.run(ptm.create_meeting(body, _who(Role.TEACHER), db))
    assert db.commits == 0


# ---- homework AI marking ------------------------------------------------------

def _ai_on(monkeypatch, task):
    class _Tasks:
        def __init__(self, db):
            pass

        async def get(self, task_id):
            return task

    monkeypatch.setattr(hw, "get_settings", lambda: SimpleNamespace(ai_grading_enabled=True))
    monkeypatch.setattr(hw, "HomeworkRepository", _Tasks)


def test_a_teacher_cannot_ai_check_another_classs_homework(monkeypatch) -> None:
    task = SimpleNamespace(id=uuid.uuid4(), section_id=uuid.UUID(OTHER))
    _ai_on(monkeypatch, task)
    queued: list = []
    background = SimpleNamespace(add_task=lambda *a, **k: queued.append(a))
    with pytest.raises(ForbiddenError):
        asyncio.run(hw.ai_check_task(str(task.id), background, _who(Role.TEACHER), _DB()))
    assert queued == []


def test_a_teacher_cannot_rerun_ai_marking_on_another_classs_hand_in(monkeypatch) -> None:
    task = SimpleNamespace(id=uuid.uuid4(), section_id=uuid.UUID(OTHER))
    _ai_on(monkeypatch, task)
    sub = SimpleNamespace(id=uuid.uuid4(), task_id=task.id, student_id=uuid.UUID(THEIR_PUPIL),
                          content="my answer", attachments=[], ai_status=None)

    class _Subs:
        def __init__(self, db):
            pass

        async def get(self, submission_id):
            return sub

    monkeypatch.setattr(hw, "HomeworkSubmissionRepository", _Subs)
    queued: list = []
    background = SimpleNamespace(add_task=lambda *a, **k: queued.append(a))
    with pytest.raises(ForbiddenError):
        asyncio.run(hw.rerun_ai_grading(str(sub.id), background, _who(Role.TEACHER), _DB()))
    assert queued == []


# ---- what families list ---------------------------------------------------------

@pytest.fixture
def family_of_mine(monkeypatch):
    async def family(db, principal):
        return {MINE}

    monkeypatch.setattr(ep, "family_section_ids", family)
    for module in (hw, ox):
        monkeypatch.setattr(module, "family_section_ids", family, raising=False)


def _where(stmt, table) -> str:
    return str(stmt).split(f"FROM {table}", 1)[1]


@pytest.mark.parametrize("role", [Role.STUDENT, Role.PARENT])
def test_a_family_lists_only_its_own_published_homework(role, family_of_mine) -> None:
    db = _DB()
    asyncio.run(hw.list_homework(
        pg=PaginationParams(limit=50, offset=0), section_id=None, task_type=None, subject_id=None,
        publish_status=None, academic_year_id=None, q=None, principal=_who(role), db=db,
    ))
    sql = _where(db.statements[0], "homework_tasks")
    assert "publish_status !=" in sql and "homework_tasks.section_id IN" in sql


@pytest.mark.parametrize("role", [Role.STUDENT, Role.PARENT])
def test_a_family_lists_only_its_own_online_exams(role, family_of_mine) -> None:
    db = _DB()
    asyncio.run(ox.list_exams(
        pg=PaginationParams(limit=50, offset=0), section_id=None, exam_type=None, q=None,
        mine_only=False, principal=_who(role), db=db,
    ))
    sql = _where(db.statements[0], "online_exams")
    assert "online_exams.status !=" in sql and "online_exams.section_id IN" in sql

    db = _DB()
    asyncio.run(ox.summary(section_id=None, principal=_who(role), db=db))
    sql = _where(db.statements[0], "online_exams")
    assert "online_exams.status !=" in sql and "online_exams.section_id IN" in sql


def test_the_principals_lists_are_unchanged(family_of_mine) -> None:
    db = _DB()
    asyncio.run(ox.list_exams(
        pg=PaginationParams(limit=50, offset=0), section_id=None, exam_type=None, q=None,
        mine_only=False, principal=_who(Role.PRINCIPAL), db=db,
    ))
    assert "WHERE" not in _where(db.statements[0], "online_exams")
