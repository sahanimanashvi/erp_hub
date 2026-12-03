"""Online-exam guards: who may read the answer key, and when a paper closes.

These pin fixes for two bugs that were invisible from the UI: the question list
(which carries `correct_index`) was gated by LMS_READ — a permission every
student holds — and nothing enforced `duration_mins`, so an attempt started while
the exam was live could be submitted hours after it closed.
"""

from __future__ import annotations

import os
import uuid
from datetime import datetime, timedelta, timezone

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import online_exams as oe  # noqa: E402
from app.models import ExamAttempt, OnlineExam, Student  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Permission, Role  # noqa: E402

NOW = datetime(2026, 8, 17, 10, 0, tzinfo=timezone.utc)


def _exam(**kw) -> OnlineExam:
    base = dict(
        id=uuid.uuid4(), school_id=uuid.uuid4(), section_id=uuid.uuid4(),
        title="Algebra", status="scheduled", duration_mins=60,
        scheduled_at=NOW - timedelta(minutes=10), pass_marks=35,
    )
    base.update(kw)
    return OnlineExam(**base)


# ---- the answer key is staff-only -----------------------------------------
def test_students_do_not_hold_the_permission_guarding_the_answer_key():
    # ExamQuestionOut carries correct_index; the route must not be reachable with
    # a permission students have.
    student = ROLE_PERMISSIONS[Role.STUDENT]
    assert Permission.LMS_READ in student, "premise: students hold LMS_READ"
    assert Permission.LMS_MANAGE not in student
    assert Permission.SUBMISSION_READ not in student


def test_parents_cannot_read_other_peoples_marks():
    parent = ROLE_PERMISSIONS[Role.PARENT]
    assert Permission.SUBMISSION_READ not in parent


def test_staff_can_still_read_marks_and_author_questions():
    for role in (Role.PRINCIPAL, Role.TEACHER):
        perms = ROLE_PERMISSIONS[role]
        assert Permission.SUBMISSION_READ in perms
        assert Permission.LMS_MANAGE in perms


# ---- section ownership -----------------------------------------------------
def test_assert_own_section_rejects_another_sections_exam():
    exam = _exam()
    outsider = Student(
        id=uuid.uuid4(), school_id=exam.school_id, section_id=uuid.uuid4(),
        admission_no="A1", first_name="Outsider",
    )
    with pytest.raises(ForbiddenError):
        oe._assert_own_section(exam, outsider)


def test_assert_own_section_allows_the_class():
    exam = _exam()
    classmate = Student(
        id=uuid.uuid4(), school_id=exam.school_id, section_id=exam.section_id,
        admission_no="A2", first_name="Classmate",
    )
    oe._assert_own_section(exam, classmate)  # must not raise


# ---- the clock -------------------------------------------------------------
def _attempt(started_at) -> ExamAttempt:
    return ExamAttempt(
        id=uuid.uuid4(), school_id=uuid.uuid4(), exam_id=uuid.uuid4(),
        student_id=uuid.uuid4(), status="in_progress", started_at=started_at,
    )


def test_deadline_is_the_exam_window_when_the_student_started_on_time():
    exam = _exam(scheduled_at=NOW, duration_mins=60)
    attempt = _attempt(NOW)
    assert oe._deadline(exam, attempt) == NOW + timedelta(minutes=60)


def test_starting_late_does_not_extend_the_paper():
    # Window 10:00–11:00; the student starts at 10:45 and gets 15 minutes, not 60.
    exam = _exam(scheduled_at=NOW, duration_mins=60)
    attempt = _attempt(NOW + timedelta(minutes=45))
    assert oe._deadline(exam, attempt) == NOW + timedelta(minutes=60)


def test_unscheduled_exam_falls_back_to_the_students_own_clock():
    exam = _exam(scheduled_at=None, duration_mins=30)
    attempt = _attempt(NOW)
    assert oe._deadline(exam, attempt) == NOW + timedelta(minutes=30)


def test_no_deadline_when_there_is_nothing_to_measure_from():
    exam = _exam(scheduled_at=None, duration_mins=30)
    assert oe._deadline(exam, _attempt(None)) is None


def test_grace_window_is_short_but_non_zero():
    # Enough to absorb clock skew, not enough to sit the paper twice over.
    assert timedelta(0) < oe.SUBMIT_GRACE <= timedelta(minutes=2)


# ---- status derivation (unchanged behaviour, pinned) -----------------------
@pytest.mark.parametrize(
    ("scheduled_at", "expected"),
    [
        (NOW + timedelta(minutes=30), "scheduled"),
        (NOW - timedelta(minutes=30), "live"),
        (NOW - timedelta(minutes=120), "completed"),
    ],
)
def test_derive_status(scheduled_at, expected):
    assert oe._derive_status("scheduled", scheduled_at, 60, NOW) == expected


def test_draft_and_cancelled_are_honoured_as_stored():
    assert oe._derive_status("draft", NOW - timedelta(minutes=5), 60, NOW) == "draft"
    assert oe._derive_status("cancelled", NOW - timedelta(minutes=5), 60, NOW) == "cancelled"
