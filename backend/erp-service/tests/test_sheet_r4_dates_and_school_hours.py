"""Bug sheet TEST 2, past dates and school hours.

Teacher BUG-009  homework and assignments took past dates.
Teacher BUG-010  exams and their datesheets took past dates.
Teacher BUG-014  a meeting could be booked at any hour, not only in school hours.
Teacher BUG-016  leave could be applied for from a past day, and for today after school.
Parent  BUG-04   the child's leave could start a few days back.
Parent  BUG-05   same-day leave could be asked for after the school day was over.

Every rule is the server's (the API is reachable without the forms), so each
row is proven on the route itself, on the school's clock (app.school_clock).
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from types import SimpleNamespace as NS
from zoneinfo import ZoneInfo

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app import school_hours as sh  # noqa: E402
from app.api.routes import exam_papers, exams, homework, hr, ptm, student_leave  # noqa: E402
from app.schemas import (  # noqa: E402
    HomeworkCreate,
    LeaveApply,
    PtmMeetingCreate,
    PtmMeetingUpdate,
    PtmRequestIn,
    StudentLeaveIn,
)

IST = ZoneInfo("Asia/Kolkata")
TODAY = date(2026, 11, 24)  # a Tuesday
MORNING = datetime(2026, 11, 24, 10, 0, tzinfo=IST)
EVENING = datetime(2026, 11, 24, 16, 0, tzinfo=IST)
HOURS = sh.SchoolHours(time(8, 30), time(14, 30), "profile")
WHO = NS(user_id=uuid.uuid4(), school_id=str(uuid.uuid4()), roles=["teacher"])


@pytest.fixture(autouse=True)
def _meetings_clock_is_this_files_today(monkeypatch):
    """The meeting tests book "tomorrow" off TODAY, a fixed date, while the PTM
    routes refuse a time before the REAL clock. So from 25 Nov 2026 at 7 AM IST
    "tomorrow at 7" was in the past, the past-time check answered first, and the
    school-hours test failed for everyone. The routes' clock is pinned to the
    same morning the other tests here already use."""
    monkeypatch.setattr(ptm, "_now_utc", lambda: MORNING.astimezone(UTC))


def _hours(monkeypatch, *modules, hours=HOURS):
    async def fake(_db):
        return hours
    for m in modules:
        monkeypatch.setattr(m, "school_hours", fake)


def _clock(monkeypatch, now, *modules):
    for m in modules:
        monkeypatch.setattr(m, "school_now", lambda: now)


# ---- the school's hours ---------------------------------------------------

def test_school_hours_come_from_the_profile_then_the_timetable_then_the_default():
    assert sh.hours_from({"classTiming": "09:00 AM - 03:30 PM"}) == sh.SchoolHours(time(9), time(15, 30), "profile")
    assert sh.hours_from({"classTiming": "12:15 PM - 05:00 PM"}).start == time(12, 15)
    # No (or an unreadable) profile timing: the timetable's first and last period.
    assert sh.hours_from({}, (time(7, 45), time(13, 50))) == sh.SchoolHours(time(7, 45), time(13, 50), "timetable")
    assert sh.hours_from({"classTiming": "morning"}, (time(7, 45), time(13, 50))).source == "timetable"
    # Nothing configured: the School Profile form's own default.
    assert sh.hours_from(None, (None, None)) == sh.SchoolHours(time(8, 30), time(14, 30), "default")


# ---- Teacher BUG-009: homework ----------------------------------------------

def _homework(**kw):
    return HomeworkCreate(section_id=str(uuid.uuid4()), title="Ch 4 exercises", **kw)


def test_tch_009_homework_cannot_be_set_or_due_in_the_past(monkeypatch):
    _clock(monkeypatch, MORNING, homework)
    for body in (
        _homework(assigned_date=TODAY - timedelta(days=3), due_date=TODAY + timedelta(days=2)),
        _homework(assigned_date=TODAY, due_date=TODAY - timedelta(days=1)),
        _homework(due_date=TODAY - timedelta(days=1)),
    ):
        with pytest.raises(AppError, match="past|before the assigned"):
            asyncio.run(homework.create_homework(body, principal=WHO, db=None))
    homework.check_task_dates(TODAY, TODAY, TODAY, last=TODAY)  # today is fine


def test_tch_009_an_edit_keeps_its_own_past_date_but_cannot_move_to_another():
    assigned, due = TODAY - timedelta(days=10), TODAY - timedelta(days=3)
    # A title change on last week's homework: nothing moved, nothing refused.
    homework.check_task_dates_on_edit(
        {"title": "x", "assigned_date": assigned, "due_date": due, "last_submission_date": due}, assigned, due, TODAY,
    )
    # Its deadline moved forward is fine; its own past assigned date stays.
    homework.check_task_dates_on_edit({"due_date": TODAY + timedelta(days=4)}, assigned, due, TODAY)
    with pytest.raises(AppError, match="date of homework cannot be in the past"):
        homework.check_task_dates_on_edit({"assigned_date": TODAY - timedelta(days=5)}, assigned, due, TODAY)
    with pytest.raises(AppError, match="due date cannot be in the past"):
        homework.check_task_dates_on_edit({"due_date": TODAY - timedelta(days=1)}, assigned, due, TODAY)


# ---- Teacher BUG-010: exams and their datesheets ----------------------------

def test_tch_010_an_exam_and_its_papers_are_refused_in_the_past(monkeypatch):
    monkeypatch.setattr(exams, "school_now", lambda: MORNING)
    with pytest.raises(AppError, match="past"):
        asyncio.run(exams.check_exam_dates(None, start=TODAY - timedelta(days=1), end=TODAY,
                                           section_id=None, class_id=None))
    monkeypatch.setattr(exam_papers, "school_now", lambda: MORNING)

    async def no_holidays(_db):
        return {}
    monkeypatch.setattr(exam_papers, "holiday_names_by_day", no_holidays)
    paper = NS(subject_name="Maths", paper_date=TODAY - timedelta(days=2))
    with pytest.raises(AppError, match="has passed"):
        asyncio.run(exam_papers.check_paper_days(None, [paper]))
    # An edit that leaves the start where it was is not re-judged.
    row = NS(start_date=TODAY - timedelta(days=5), end_date=TODAY - timedelta(days=4))
    assert not exams.exam_dates_moved({"name": "Unit 1", "start_date": row.start_date}, row)


# ---- Teacher BUG-014: meetings in school hours ------------------------------

def _at(h, m=0, day=TODAY + timedelta(days=1)):
    return datetime.combine(day, time(h, m), tzinfo=IST).astimezone(UTC)


def test_tch_014_a_meeting_is_booked_only_inside_school_hours(monkeypatch):
    _hours(monkeypatch, ptm)

    async def in_scope(*_a, **_k):
        return None
    monkeypatch.setattr(ptm, "assert_student_in_scope", in_scope)
    monkeypatch.setattr(ptm, "assert_section_in_scope", in_scope)
    for start, mins in ((_at(20), 30), (_at(7), 30), (_at(14, 15), 30)):
        body = PtmMeetingCreate(title="Progress", scheduled_at=start, duration_mins=mins)
        with pytest.raises(AppError, match="school hours, 8:30 AM to 2:30 PM"):
            asyncio.run(ptm.create_meeting(body, principal=WHO, db=None))
    assert sh.meeting_hours_problem(_at(14).astimezone(IST), 30, HOURS) is None
    assert sh.meeting_hours_problem(_at(8, 30).astimezone(IST), 30, HOURS) is None


def test_tch_014_moving_a_meeting_out_of_hours_is_refused(monkeypatch):
    _hours(monkeypatch, ptm)
    row = NS(id=uuid.uuid4(), scheduled_at=_at(10), duration_mins=30, status="scheduled", student_id=None,
             completed_at=None, teacher_id=None, created_by=WHO.user_id)

    class _DB:
        async def execute(self, *_a, **_k):
            return NS(scalar_one_or_none=lambda: row)

    async def mine(*_a, **_k):
        return None
    monkeypatch.setattr(ptm, "_assert_mine", mine)
    with pytest.raises(AppError, match="school hours"):
        asyncio.run(ptm.update_meeting(str(row.id), PtmMeetingUpdate(scheduled_at=_at(19)), principal=WHO, db=_DB()))
    with pytest.raises(AppError, match="past"):
        asyncio.run(ptm.update_meeting(str(row.id), PtmMeetingUpdate(scheduled_at=_at(10, day=TODAY - timedelta(days=2))),
                                       principal=WHO, db=_DB()))


def test_tch_014_a_parent_asks_for_a_time_inside_school_hours(monkeypatch):
    _hours(monkeypatch, ptm)
    child = NS(id=uuid.uuid4(), section_id=uuid.uuid4(), first_name="Akash", last_name="Kumar",
               guardian_id=uuid.uuid4(), g_first="Rohit", g_last="Kumar")
    rows = [child, NS()]  # the child, then "this teacher teaches the class"

    class _DB:
        async def execute(self, *_a, **_k):
            return NS(first=lambda: rows.pop(0) if rows else None)

    body = PtmRequestIn(student_id=str(child.id), teacher_id=str(uuid.uuid4()),
                        preferred_at=_at(18), mode="in_person", topic="Maths homework")
    with pytest.raises(AppError, match="school hours"):
        asyncio.run(ptm.request_meeting(body, principal=WHO, db=_DB()))


# ---- Teacher BUG-016: an employee's own leave -------------------------------

def _apply_staff_leave(monkeypatch, now, start):
    _clock(monkeypatch, now, hr)
    _hours(monkeypatch, hr)

    async def me(*_a, **_k):
        return NS(id=uuid.uuid4())

    async def checked(*_a, **_k):
        raise RuntimeError("reached the overlap and balance checks")
    monkeypatch.setattr(hr, "_my_staff", me)
    monkeypatch.setattr(hr, "_check_leave", checked)
    body = LeaveApply(from_date=start, to_date=start + timedelta(days=1), reason="Family function")
    asyncio.run(hr.apply_my_leave(body, principal=WHO, db=None))


def test_tch_016_staff_leave_from_a_past_day_is_refused(monkeypatch):
    with pytest.raises(AppError, match="past date"):
        _apply_staff_leave(monkeypatch, MORNING, TODAY - timedelta(days=1))


def test_tch_016_staff_leave_for_today_only_before_school_ends(monkeypatch):
    with pytest.raises(AppError, match="school day ended at 2:30 PM"):
        _apply_staff_leave(monkeypatch, EVENING, TODAY)
    # During the school day, and for tomorrow in the evening, it goes on.
    for now, start in ((MORNING, TODAY), (EVENING, TODAY + timedelta(days=1))):
        with pytest.raises(RuntimeError, match="reached"):
            _apply_staff_leave(monkeypatch, now, start)


# ---- Parent BUG-04 and BUG-05: a child's leave -------------------------------

def _apply_child_leave(monkeypatch, now, start, days=1):
    kid = str(uuid.uuid4())
    _clock(monkeypatch, now, student_leave)
    _hours(monkeypatch, student_leave)

    async def mine(*_a, **_k):
        return {kid}
    monkeypatch.setattr(student_leave, "_my_children_ids", mine)

    class _Added(RuntimeError):
        pass

    class _DB:
        def add(self, _row):
            raise _Added("filed")
    body = StudentLeaveIn(student_id=kid, from_date=start, to_date=start + timedelta(days=days - 1))
    asyncio.run(student_leave.apply(body, principal=WHO, db=_DB()))


def test_par_04_a_childs_leave_cannot_start_in_the_past(monkeypatch):
    for back in (1, 3, 7):
        with pytest.raises(AppError, match="past date"):
            _apply_child_leave(monkeypatch, MORNING, TODAY - timedelta(days=back))
    with pytest.raises(AppError, match="30 days"):
        _apply_child_leave(monkeypatch, MORNING, TODAY + timedelta(days=1), days=31)
    with pytest.raises(RuntimeError, match="filed"):
        _apply_child_leave(monkeypatch, MORNING, TODAY, days=30)


def test_par_05_same_day_leave_only_before_the_school_day_ends(monkeypatch):
    with pytest.raises(AppError, match="school day ended"):
        _apply_child_leave(monkeypatch, EVENING, TODAY)
    with pytest.raises(RuntimeError, match="filed"):
        _apply_child_leave(monkeypatch, EVENING, TODAY + timedelta(days=1))
