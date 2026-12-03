"""Security regression: three teacher routes held to the teacher's own classes.

* DELETE /attendance/{id} and DELETE /attendance?date= checked only the
  permission, so any teacher could clear any class's daily register. They now
  follow marking's rule (mark_bulk): the class teacher's sections only.
* GET /students/{id}/guardians was open while GET /students/{id} was scoped,
  so a teacher could still read any family's contact details by student id.
* GET /guardians listed every family in the school to every teacher.

The principal and office staff are not narrowed by any of them.
"""
from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.attendance as att  # noqa: E402
import app.api.routes.people as people  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())
MINE, OTHER = str(uuid.uuid4()), str(uuid.uuid4())
DAY = date(2026, 8, 13)


class _Result:
    def __init__(self, rows=()):
        self._rows = list(rows)

    def all(self):
        return self._rows

    def scalar_one_or_none(self):
        return self._rows[0] if self._rows else None

    def scalars(self):
        return iter(self._rows)


class _DB:
    def __init__(self, *results):
        self._queue = list(results)
        self.deleted: list = []
        self.commits = 0

    async def execute(self, *a, **k):
        return self._queue.pop(0) if self._queue else _Result()

    async def delete(self, row):
        self.deleted.append(row)

    async def commit(self):
        self.commits += 1


def _who(role):
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role)


def _mark(section, person_type="student"):
    return SimpleNamespace(id=uuid.uuid4(), person_type=person_type, person_id=uuid.uuid4(),
                           section_id=uuid.UUID(section) if section else None, date=DAY)


@pytest.fixture
def class_teacher_of_mine(monkeypatch):
    async def own(principal, db):
        return {MINE} if principal.role is Role.TEACHER else None

    monkeypatch.setattr(att, "my_class_teacher_section_ids", own)


# ---- attendance deletes ----------------------------------------------------

def test_a_teacher_cannot_delete_a_mark_in_another_class(class_teacher_of_mine) -> None:
    row = _mark(OTHER)
    db = _DB(_Result([row]))
    with pytest.raises(ForbiddenError):
        asyncio.run(att.delete_record(row.id, _who(Role.TEACHER), db))
    assert db.deleted == [] and db.commits == 0


def test_a_teacher_deletes_a_mark_in_their_own_class(class_teacher_of_mine) -> None:
    row = _mark(MINE)
    db = _DB(_Result([row]))
    asyncio.run(att.delete_record(row.id, _who(Role.TEACHER), db))
    assert db.deleted == [row]


def test_an_unfiled_mark_counts_against_the_pupils_own_class(class_teacher_of_mine) -> None:
    row = _mark(None)
    db = _DB(_Result([row]), _Result([(row.person_id, uuid.UUID(OTHER))]))
    with pytest.raises(ForbiddenError):
        asyncio.run(att.delete_record(row.id, _who(Role.TEACHER), db))
    assert db.deleted == []


def test_clearing_a_day_with_another_class_in_it_is_refused_whole(class_teacher_of_mine) -> None:
    rows = [_mark(MINE), _mark(OTHER)]
    db = _DB(_Result(rows))
    with pytest.raises(ForbiddenError):
        asyncio.run(att.delete_day(DAY, None, "student", _who(Role.TEACHER), db))
    assert db.deleted == []


def test_a_teacher_clears_their_own_class_for_a_day(class_teacher_of_mine) -> None:
    rows = [_mark(MINE), _mark(MINE)]
    db = _DB(_Result(rows))
    out = asyncio.run(att.delete_day(DAY, uuid.UUID(MINE), "student", _who(Role.TEACHER), db))
    assert db.deleted == rows and "2" in out.message


def test_the_principal_is_not_narrowed(class_teacher_of_mine) -> None:
    rows = [_mark(MINE), _mark(OTHER)]
    db = _DB(_Result(rows))
    asyncio.run(att.delete_day(DAY, None, "student", _who(Role.PRINCIPAL), db))
    assert db.deleted == rows


# ---- guardians -------------------------------------------------------------

def test_a_teacher_cannot_read_the_family_of_a_pupil_they_do_not_teach(monkeypatch) -> None:
    async def mine(principal, db):
        return {MINE}

    class _Students:
        def __init__(self, db):
            pass

        async def get(self, sid):
            return SimpleNamespace(id=sid, section_id=uuid.UUID(OTHER))

    monkeypatch.setattr("skolar_common.teacher_scope.my_section_ids", mine)
    monkeypatch.setattr(people, "StudentRepository", _Students)
    with pytest.raises(ForbiddenError):
        asyncio.run(people.student_guardians(str(uuid.uuid4()), _who(Role.TEACHER), _DB()))


def test_the_guardian_list_is_scoped_for_a_teacher(monkeypatch) -> None:
    asked: dict = {}

    async def mine(principal, db):
        return {MINE}

    class _Guardians:
        def __init__(self, db):
            pass

        async def list_paginated(self, *, limit, offset, extra_where=None):
            asked["scope"] = extra_where
            return [], 0

    class _Links:
        def __init__(self, db):
            pass

        async def list_all(self, **kw):
            return []

    class _Students(_Links):
        pass

    monkeypatch.setattr(people, "my_section_ids", mine)
    monkeypatch.setattr(people, "GuardianRepository", _Guardians)
    monkeypatch.setattr(people, "StudentGuardianRepository", _Links)
    monkeypatch.setattr(people, "StudentRepository", _Students)
    pg = PaginationParams(limit=50, offset=0)
    asyncio.run(people.list_guardians(pg, _who(Role.TEACHER), _DB()))
    assert asked["scope"] is not None
    sql = str(asked["scope"])
    assert "student_guardians" in sql and "students" in sql and "section_id" in sql

    asked.clear()
    async def unscoped(principal, db):
        return None

    monkeypatch.setattr(people, "my_section_ids", unscoped)
    asyncio.run(people.list_guardians(pg, _who(Role.PRINCIPAL), _DB()))
    assert asked["scope"] is None
