"""Teacher TEST 2 BUG-003: Attendance should show only the class the teacher is
class teacher of.

The staff Attendance page offered every section the teacher taught a period in,
and every section in the school when they had none, and POST /attendance/bulk
accepted a teacher's register for any section they taught. The daily register is
the class teacher's: the page offers only their class-teacher sections, and the
endpoint refuses a teacher's student marks for any other section. The periods a
teacher teaches are marked on the period register, which this does not touch.
The principal is not narrowed.
"""

from __future__ import annotations

import os
import sys
import uuid
from datetime import date
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.attendance as att  # noqa: E402
from app.schemas import AttendanceBulk, AttendanceMark  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402
from skolar_common.teacher_scope import my_class_teacher_section_ids  # noqa: E402

SCHOOL = str(uuid.uuid4())
DAY = date(2026, 8, 13)


class _Row:
    def __init__(self, **cols):
        self.__dict__.update(cols)


class _Result:
    def __init__(self, rows=()):
        self._rows = list(rows)

    def all(self):
        return self._rows

    def first(self):
        return self._rows[0] if self._rows else None

    def __iter__(self):
        return iter(self._rows)


class FakeDB:
    """Answers queued results in call order and counts commits."""

    def __init__(self, *results):
        self._queue = list(results)
        self.commits = 0

    async def execute(self, *a, **k):
        return self._queue.pop(0) if self._queue else _Result()

    async def commit(self):
        self.commits += 1


def _teacher():
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.TEACHER)


def _register(section, n=2):
    pupils = [str(uuid.uuid4()) for _ in range(n)]
    marks = [AttendanceMark(person_type="student", person_id=p, section_id=str(section), date=DAY, status="present")
             for p in pupils]
    roll = _Result(rows=[_Row(id=p, section_id=section) for p in pupils])
    return marks, roll


def _teacher_db(section, roll, class_teacher_of):
    staff = _Result(rows=[_Row(id=uuid.uuid4())])
    return FakeDB(
        staff, _Result(rows=[_Row(section_id=section)]),          # teaches a period there
        roll,                                                     # the pupils are on its roll
        staff, _Result(rows=[_Row(id=s) for s in class_teacher_of]),  # class teacher of...
    )


async def test_a_subject_teacher_cannot_take_another_class_teachers_daily_register():
    """Class 10 is on their timetable, but its class teacher is someone else."""
    class10 = uuid.uuid4()
    marks, roll = _register(class10)
    db = _teacher_db(class10, roll, class_teacher_of=[uuid.uuid4()])  # their own Class 3
    with pytest.raises(ForbiddenError) as err:
        await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_teacher(), db=db)
    assert "class teacher" in str(err.value)
    assert db.commits == 0


async def test_a_teacher_who_is_class_teacher_of_nothing_cannot_take_a_daily_register():
    section = uuid.uuid4()
    marks, roll = _register(section)
    db = _teacher_db(section, roll, class_teacher_of=[])
    with pytest.raises(ForbiddenError):
        await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_teacher(), db=db)
    assert db.commits == 0


async def test_the_class_teacher_takes_their_own_register(monkeypatch):
    monkeypatch.setattr(att, "_emit_attendance", lambda *a: None)
    class3 = uuid.uuid4()
    marks, roll = _register(class3, n=3)
    db = _teacher_db(class3, roll, class_teacher_of=[class3])
    out = await att.mark_bulk(body=AttendanceBulk(records=marks), principal=_teacher(), db=db)
    assert out.message == "Marked 3 records"
    assert db.commits == 1


async def test_the_principal_is_not_narrowed_to_class_teacher_sections(monkeypatch):
    monkeypatch.setattr(att, "_emit_attendance", lambda *a: None)
    marks, roll = _register(uuid.uuid4())
    db = FakeDB(roll)  # the roll lookup and nothing else: no scope reads at all
    out = await att.mark_bulk(body=AttendanceBulk(records=marks),
                              principal=Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL), db=db)
    assert out.message == "Marked 2 records"


async def test_class_teacher_scope_is_none_for_a_principal_and_empty_for_an_unlinked_teacher():
    assert await my_class_teacher_section_ids(Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL), FakeDB()) is None
    assert await my_class_teacher_section_ids(_teacher(), FakeDB(_Result())) == set()
    own = uuid.uuid4()
    got = await my_class_teacher_section_ids(_teacher(), FakeDB(_Result(rows=[_Row(id=1)]), _Result(rows=[_Row(id=own)])))
    assert got == {str(own)}
