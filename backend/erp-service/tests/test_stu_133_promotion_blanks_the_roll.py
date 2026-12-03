"""STU-133: a promoted student has no roll in the new section until one is given.

Promotion opens the new enrollment without a roll, but `_set_current` copied a
roll onto the student only when the enrollment had one, so the roster kept last
year's number in the new class.
"""

from __future__ import annotations

import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import inspect  # noqa: E402
from types import SimpleNamespace  # noqa: E402

from app.api.routes import enrollments  # noqa: E402


class FakeResult:
    def __init__(self, obj):
        self.obj = obj

    def scalar_one_or_none(self):
        return self.obj


class FakeSession:
    def __init__(self, student):
        self.student = student
        self.calls = 0

    async def execute(self, _stmt):
        self.calls += 1
        # First the "clear the other current rows" update, then the student lookup.
        return FakeResult(self.student if self.calls == 2 else None)


def _rows(roll_on_student="77", roll_on_enrollment=None):
    student = SimpleNamespace(id=uuid.uuid4(), section_id=None, academic_year_id=None, roll_no=roll_on_student)
    row = SimpleNamespace(
        id=uuid.uuid4(), student_id=student.id, section_id=uuid.uuid4(),
        academic_year_id=uuid.uuid4(), roll_no=roll_on_enrollment, is_current=False,
    )
    return student, row


async def test_promotion_clears_last_years_roll():
    student, new = _rows()
    await enrollments._set_current(FakeSession(student), new, roll_follows=True)
    assert student.roll_no is None
    assert student.section_id == new.section_id


async def test_elsewhere_a_blank_enrollment_roll_leaves_the_students_alone():
    student, row = _rows()
    await enrollments._set_current(FakeSession(student), row)
    assert student.roll_no == "77"


async def test_a_given_roll_is_always_copied():
    student, row = _rows(roll_on_enrollment="4")
    await enrollments._set_current(FakeSession(student), row)
    assert student.roll_no == "4"


def test_promote_asks_for_the_roll_to_follow():
    assert "await _set_current(db, new, roll_follows=True)" in inspect.getsource(enrollments.promote)
