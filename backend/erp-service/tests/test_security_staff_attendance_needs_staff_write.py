"""Security regression: a teacher cannot write or clear STAFF attendance.

Both attendance write routes sit behind GRADE_WRITE, which every teacher holds,
and every scope check covered student rows only. A teacher could POST a staff
row marking a colleague absent, or DELETE a staff mark or a whole staff day,
and payroll (hr._lop_days) counts each absent staff day as loss of pay.

Staff rows now need STAFF_WRITE as well: the principal (or an office login
granted the Employee module). Student marking is unchanged.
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
from app.schemas import AttendanceBulk, AttendanceMark  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import Permission, Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())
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
        self.executed: list = []
        self.deleted: list = []
        self.commits = 0

    async def execute(self, stmt, *a, **k):
        self.executed.append(stmt)
        return self._queue.pop(0) if self._queue else _Result()

    async def delete(self, row):
        self.deleted.append(row)

    async def commit(self):
        self.commits += 1


def _who(role, *extra):
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role,
                     permissions=frozenset(extra))


def _staff_mark():
    return SimpleNamespace(id=uuid.uuid4(), person_type="staff", person_id=uuid.uuid4(),
                           section_id=None, date=DAY)


def _absent_colleague():
    return AttendanceBulk(records=[AttendanceMark(
        person_type="staff", person_id=str(uuid.uuid4()), date=DAY, status="absent")])


def test_a_teacher_cannot_mark_a_colleague_absent() -> None:
    db = _DB()
    with pytest.raises(ForbiddenError):
        asyncio.run(att.mark_bulk(_absent_colleague(), _who(Role.TEACHER), db))
    # Refused before anything was read or written.
    assert db.executed == [] and db.commits == 0


def test_a_teacher_cannot_slip_a_staff_row_into_a_student_register() -> None:
    body = AttendanceBulk(records=[
        AttendanceMark(person_type="student", person_id=str(uuid.uuid4()), date=DAY, status="present"),
        AttendanceMark(person_type="staff", person_id=str(uuid.uuid4()), date=DAY, status="absent"),
    ])
    db = _DB()
    with pytest.raises(ForbiddenError):
        asyncio.run(att.mark_bulk(body, _who(Role.TEACHER), db))
    assert db.commits == 0


def test_the_principal_marks_staff_attendance(monkeypatch) -> None:
    monkeypatch.setattr(att, "_emit_attendance", lambda *a: None)
    body = _absent_colleague()
    staff_id = body.records[0].person_id
    # The only read before the write: does that staff member exist?
    db = _DB(_Result([SimpleNamespace(id=staff_id)]))
    out = asyncio.run(att.mark_bulk(body, _who(Role.PRINCIPAL), db))
    assert out.message == "Marked 1 records" and db.commits == 1


def test_a_teacher_cannot_delete_a_staff_mark() -> None:
    row = _staff_mark()
    db = _DB(_Result([row]))
    with pytest.raises(ForbiddenError):
        asyncio.run(att.delete_record(row.id, _who(Role.TEACHER), db))
    assert db.deleted == [] and db.commits == 0


def test_a_teacher_cannot_clear_a_staff_day() -> None:
    db = _DB(_Result([_staff_mark(), _staff_mark()]))
    with pytest.raises(ForbiddenError):
        asyncio.run(att.delete_day(DAY, None, "staff", _who(Role.TEACHER), db))
    assert db.executed == [] and db.deleted == []


def test_the_office_with_staff_write_clears_a_staff_day() -> None:
    rows = [_staff_mark(), _staff_mark()]
    db = _DB(_Result(rows))
    # A staff login granted the Employee module: STAFF_WRITE on its token, and
    # GRADE_WRITE to reach the route at all.
    office = _who(Role.STAFF, Permission.STAFF_WRITE, Permission.GRADE_WRITE)
    out = asyncio.run(att.delete_day(DAY, None, "staff", office, db))
    assert db.deleted == rows and "2" in out.message


def test_the_principal_deletes_a_staff_mark() -> None:
    row = _staff_mark()
    db = _DB(_Result([row]))
    asyncio.run(att.delete_record(row.id, _who(Role.PRINCIPAL), db))
    assert db.deleted == [row]
