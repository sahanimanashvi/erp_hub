"""Security regression: a teacher reads only their own classes' marks and work.

Three reads checked nothing but SUBMISSION_READ, which every teacher holds
school-wide: ``GET /lms/results/by-student/{id}`` (any pupil's marksheet),
``GET /lms/exams/{id}/results`` (any class's marks on a sheet) and
``GET /lms/assignments/{id}/submissions`` (any class's hand-ins). A teacher
is now held to the sections they teach, or the sheet or course they own; the
principal still reads the whole school.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from types import SimpleNamespace as NS

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Principal, Role  # noqa: E402

from app.api.routes import exams, submissions  # noqa: E402

MY_SECTION, OTHER_SECTION = str(uuid.uuid4()), str(uuid.uuid4())
MY_STAFF_ID, OTHER_STAFF_ID = str(uuid.uuid4()), str(uuid.uuid4())
PG = PaginationParams(limit=20, offset=0)


def _caller(role: Role) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=role,
                     permissions=frozenset(ROLE_PERMISSIONS[role]))


class _Res:
    def __init__(self, first=None, rows=()):
        self._first, self._rows = first, list(rows)

    def first(self):
        return self._first

    def all(self):
        return self._rows

    def __iter__(self):
        return iter(self._rows)


class _Db:
    """Answers the teacher-scope reads: my staff row, my sections, a pupil's section."""

    def __init__(self, student_section: str | None = None) -> None:
        self.student_section = student_section

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        if "FROM staff" in sql:
            return _Res(first=NS(id=MY_STAFF_ID))
        if "teaching_assignments" in sql:
            return _Res(rows=[NS(section_id=MY_SECTION)])
        if "FROM students WHERE id" in sql:
            return _Res(first=NS(section_id=self.student_section))
        if "FROM exam_results" in sql:
            return _Res(rows=[])
        raise AssertionError(f"unexpected query: {sql}")


def _repo(**methods):
    class _Repo:
        def __init__(self, _db):
            pass
    for name, value in methods.items():
        async def method(self, *_a, _v=value, **_k):
            return _v
        setattr(_Repo, name, method)
    return _Repo


# ---- results/by-student -------------------------------------------------------

@pytest.fixture
def no_formal(monkeypatch):
    async def none(*_a, **_k):
        return []
    monkeypatch.setattr(exams, "formal_results", none)


def _marksheet(role: Role, student_section: str):
    return asyncio.run(exams.results_by_student(
        str(uuid.uuid4()), principal=_caller(role), db=_Db(student_section)))


def test_a_teacher_cannot_read_another_class_pupils_marksheet(no_formal):
    with pytest.raises(ForbiddenError, match="don't teach that student"):
        _marksheet(Role.TEACHER, OTHER_SECTION)


def test_a_teacher_reads_their_own_pupils_marksheet(no_formal):
    assert _marksheet(Role.TEACHER, MY_SECTION) == []


def test_the_principal_reads_any_pupils_marksheet(no_formal):
    assert _marksheet(Role.PRINCIPAL, OTHER_SECTION) == []


# ---- exams/{id}/results ---------------------------------------------------------

def _sheet_results(monkeypatch, role: Role, *, section, teacher):
    monkeypatch.setattr(exams, "ExamRepository",
                        _repo(get=NS(id="e", section_id=section, teacher_id=teacher)))
    monkeypatch.setattr(exams, "ExamResultRepository", _repo(list_paginated=([], 0)))
    return asyncio.run(exams.list_results("e", pg=PG, principal=_caller(role), db=_Db()))


def test_a_teacher_cannot_read_another_class_mark_sheet(monkeypatch):
    with pytest.raises(ForbiddenError, match="mark sheet isn't for a class you teach"):
        _sheet_results(monkeypatch, Role.TEACHER, section=OTHER_SECTION, teacher=OTHER_STAFF_ID)


def test_a_sheet_with_no_class_or_owner_is_not_every_teachers(monkeypatch):
    with pytest.raises(ForbiddenError):
        _sheet_results(monkeypatch, Role.TEACHER, section=None, teacher=None)


@pytest.mark.parametrize("section, teacher", [(MY_SECTION, OTHER_STAFF_ID),
                                              (OTHER_SECTION, MY_STAFF_ID)])
def test_a_teacher_reads_a_sheet_for_their_class_or_their_own(monkeypatch, section, teacher):
    assert _sheet_results(monkeypatch, Role.TEACHER, section=section, teacher=teacher).meta.total == 0


def test_the_principal_reads_any_mark_sheet(monkeypatch):
    out = _sheet_results(monkeypatch, Role.PRINCIPAL, section=OTHER_SECTION, teacher=OTHER_STAFF_ID)
    assert out.meta.total == 0


# ---- assignments/{id}/submissions -----------------------------------------------

def _hand_ins(monkeypatch, role: Role, *, section, teacher):
    monkeypatch.setattr(submissions, "AssignmentRepository",
                        _repo(get=NS(id="a", course_id=uuid.uuid4())))
    monkeypatch.setattr(submissions, "CourseRepository",
                        _repo(get=NS(id="c", section_id=section, teacher_id=teacher)))
    monkeypatch.setattr(submissions, "SubmissionRepository", _repo(list_paginated=([], 0)))
    return asyncio.run(submissions.list_submissions("a", pg=PG, principal=_caller(role), db=_Db()))


def test_a_teacher_cannot_read_another_class_hand_ins(monkeypatch):
    with pytest.raises(ForbiddenError, match="assignment isn't for a class you teach"):
        _hand_ins(monkeypatch, Role.TEACHER, section=OTHER_SECTION, teacher=OTHER_STAFF_ID)


def test_a_teacher_reads_their_own_class_hand_ins(monkeypatch):
    assert _hand_ins(monkeypatch, Role.TEACHER, section=MY_SECTION, teacher=None).meta.total == 0


def test_the_principal_reads_any_class_hand_ins(monkeypatch):
    out = _hand_ins(monkeypatch, Role.PRINCIPAL, section=OTHER_SECTION, teacher=OTHER_STAFF_ID)
    assert out.meta.total == 0
