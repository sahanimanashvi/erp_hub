"""Unit tests: schema validation + ORM serialization. (RLS/CRUD proven live.)"""

from __future__ import annotations

import os
import uuid
from datetime import time

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.serialize import orm_to_dict  # noqa: E402
from app.models import Student  # noqa: E402
from app.schemas import (  # noqa: E402
    StudentCreate,
    TimetableSlotCreate,
    TimetableSlotUpdate,
    _period_runs_forwards,
)
from pydantic import ValidationError  # noqa: E402


def test_orm_to_dict_stringifies_uuids():
    s = Student(
        id=uuid.uuid4(), school_id=uuid.uuid4(), section_id=uuid.uuid4(),
        admission_no="A1", first_name="Riya",
    )
    d = orm_to_dict(s)
    assert isinstance(d["id"], str)
    assert isinstance(d["school_id"], str)
    assert isinstance(d["section_id"], str)
    assert d["admission_no"] == "A1"


def test_orm_to_dict_keeps_none_ids_none():
    s = Student(id=uuid.uuid4(), school_id=uuid.uuid4(), admission_no="A2", first_name="X")
    d = orm_to_dict(s)
    assert d["section_id"] is None  # nullable FK stays None, not "None"


def test_student_gender_validation():
    with pytest.raises(ValidationError):
        StudentCreate(admission_no="A1", first_name="X", gender="unknown")
    ok = StudentCreate(admission_no="A1", first_name="X", gender="female")
    assert ok.gender == "female"


def test_timetable_day_bounds():
    with pytest.raises(ValidationError):
        TimetableSlotCreate(section_id="s", subject_id="s", day_of_week=7, period_no=1)
    ok = TimetableSlotCreate(section_id="s", subject_id="s", day_of_week=0, period_no=3)
    assert ok.period_no == 3


def test_tt_015_period_ending_before_it_starts_is_refused():
    """TT-015: Add Slot took Start 10:00 with End 09:00 and saved it.

    The grid then read "10:00 - 09:00" and every reader of a slot's hours had a
    window containing no minute of the day. A period of zero length goes the
    same way. Either hour on its own is still allowed — a period may be filed
    by its number alone.
    """
    slot = dict(section_id="s", subject_id="s", day_of_week=3, period_no=1)

    with pytest.raises(ValidationError):
        TimetableSlotCreate(**slot, start_time=time(10, 0), end_time=time(9, 0))
    with pytest.raises(ValidationError):
        TimetableSlotCreate(**slot, start_time=time(10, 0), end_time=time(10, 0))
    with pytest.raises(ValidationError):
        TimetableSlotUpdate(start_time=time(10, 0), end_time=time(9, 0))

    ok = TimetableSlotCreate(**slot, start_time=time(10, 0), end_time=time(10, 45))
    assert ok.end_time == time(10, 45)
    assert TimetableSlotCreate(**slot).end_time is None
    assert TimetableSlotCreate(**slot, start_time=time(10, 0)).end_time is None


def test_tt_015_patching_one_hour_is_checked_against_the_stored_one():
    """The half the schema cannot see.

    An edit that moves End alone passes TimetableSlotUpdate — there is no start
    in the payload to compare it with — so update_slot compares it with the
    hour already on the row. Dragging End back to 09:00 on a 10:00 period is
    the case that slipped through.
    """
    with pytest.raises(ValueError):
        _period_runs_forwards(time(10, 0), time(9, 0))
    _period_runs_forwards(time(10, 0), time(10, 45))
    _period_runs_forwards(None, time(9, 0))
    _period_runs_forwards(time(10, 0), None)
