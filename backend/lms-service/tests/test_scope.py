"""Learner scoping — a pupil may only reach their OWN section's course work.

`LMS_READ` and `SUBMISSION_WRITE` are school-wide permissions. That is right for
browsing, but the course-detail and submission routes trusted them on their own:

  * `GET /lms/courses/{id}` (and its lessons and assignments) rendered any
    course in the school in full. Confirmed from a Class 6 A session against two
    different Class 10 courses.
  * `POST /lms/assignments/{id}/submissions` reached the handler and failed only
    on payload validation — no scope check ran at all, and `student_id` came
    from the request body, so work could be filed under a classmate's name.

These tests pin the helpers in `app.api.scope` and the fact that the routes call
them.
"""

from __future__ import annotations

import inspect
import os
import uuid
from dataclasses import dataclass

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api import scope  # noqa: E402
from app.api.routes import courses as courses_routes  # noqa: E402
from app.api.routes import submissions as submissions_routes  # noqa: E402
from app.models import Course  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Permission, Principal, Role  # noqa: E402

SECTION_A = uuid.uuid4()
SECTION_B = uuid.uuid4()
STUDENT_ID = uuid.uuid4()


def _principal(role: Role) -> Principal:
    return Principal(
        user_id=str(uuid.uuid4()),
        school_id=str(uuid.uuid4()),
        role=role,
        permissions=frozenset(ROLE_PERMISSIONS[role]),
    )


@dataclass
class _Row:
    """Stand-in for the single-row result of the students lookup."""

    id: uuid.UUID
    section_id: uuid.UUID | None


class _FakeDb:
    """Returns one fixed students row, whatever is asked."""

    def __init__(self, row: _Row | None) -> None:
        self._row = row

    async def execute(self, *_args, **_kwargs):
        row = self._row

        class _Result:
            def first(self):
                return row

        return _Result()


def _course(section_id: uuid.UUID | None) -> Course:
    return Course(
        id=uuid.uuid4(), school_id=uuid.uuid4(), title="Mathematics", section_id=section_id
    )


# ---- the premise -----------------------------------------------------------
def test_students_hold_the_wide_permissions_these_routes_used_to_trust():
    perms = ROLE_PERMISSIONS[Role.STUDENT]
    assert Permission.LMS_READ in perms
    assert Permission.SUBMISSION_WRITE in perms
    # …and none of the staff ones, which is what `is_staff` keys off.
    assert Permission.LMS_MANAGE not in perms
    assert Permission.SUBMISSION_READ not in perms


def test_parents_are_not_staff_either():
    assert not scope.is_staff(_principal(Role.PARENT))


@pytest.mark.parametrize("role", [Role.PRINCIPAL, Role.TEACHER])
def test_staff_are_recognised_as_staff(role):
    assert scope.is_staff(_principal(role))


# ---- course scope ----------------------------------------------------------
@pytest.mark.anyio
async def test_a_student_cannot_open_another_sections_course():
    db = _FakeDb(_Row(STUDENT_ID, SECTION_A))
    with pytest.raises(ForbiddenError):
        await scope.assert_course_in_scope(_course(SECTION_B), _principal(Role.STUDENT), db)


@pytest.mark.anyio
async def test_a_student_can_open_their_own_sections_course():
    db = _FakeDb(_Row(STUDENT_ID, SECTION_A))
    await scope.assert_course_in_scope(_course(SECTION_A), _principal(Role.STUDENT), db)


@pytest.mark.anyio
async def test_a_course_with_no_section_stays_readable():
    """Unassigned is school-wide material, not someone else's."""
    db = _FakeDb(_Row(STUDENT_ID, SECTION_A))
    await scope.assert_course_in_scope(_course(None), _principal(Role.STUDENT), db)


@pytest.mark.anyio
async def test_staff_are_not_narrowed_to_a_section():
    db = _FakeDb(None)
    await scope.assert_course_in_scope(_course(SECTION_B), _principal(Role.TEACHER), db)


@pytest.mark.anyio
async def test_a_login_with_no_student_record_is_refused_not_waved_through():
    db = _FakeDb(None)
    with pytest.raises(ForbiddenError):
        await scope.assert_course_in_scope(_course(SECTION_A), _principal(Role.STUDENT), db)


@pytest.mark.anyio
async def test_a_student_with_no_section_is_refused():
    db = _FakeDb(_Row(STUDENT_ID, None))
    with pytest.raises(ForbiddenError):
        await scope.assert_course_in_scope(_course(SECTION_A), _principal(Role.STUDENT), db)


# ---- submission identity ---------------------------------------------------
@pytest.mark.anyio
async def test_a_student_cannot_submit_under_someone_elses_id():
    db = _FakeDb(_Row(STUDENT_ID, SECTION_A))
    with pytest.raises(ForbiddenError):
        await scope.assert_own_student_id(str(uuid.uuid4()), _principal(Role.STUDENT), db)


@pytest.mark.anyio
async def test_a_student_may_submit_under_their_own_id():
    db = _FakeDb(_Row(STUDENT_ID, SECTION_A))
    await scope.assert_own_student_id(str(STUDENT_ID), _principal(Role.STUDENT), db)


@pytest.mark.anyio
async def test_staff_may_file_work_for_a_pupil():
    db = _FakeDb(None)
    await scope.assert_own_student_id(str(uuid.uuid4()), _principal(Role.TEACHER), db)


# ---- the routes actually call the helpers ----------------------------------
@pytest.mark.parametrize(
    "handler",
    ["get_course", "list_lessons", "list_assignments"],
)
def test_every_course_read_route_is_scoped(handler):
    src = inspect.getsource(getattr(courses_routes, handler))
    assert "assert_course_in_scope" in src, (
        f"{handler} must narrow LMS_READ to the caller's own section; gating the "
        "course header while leaving lessons open only moves the leak one call along"
    )


def test_the_submission_route_checks_both_scope_and_identity():
    src = inspect.getsource(submissions_routes.submit)
    assert "assert_course_in_scope" in src
    assert "assert_own_student_id" in src


def test_scope_checks_run_before_anything_is_written():
    src = inspect.getsource(submissions_routes.submit)
    checks = max(src.index("assert_course_in_scope"), src.index("assert_own_student_id"))
    write = src.index("repo.create(")
    assert checks < write, "authorisation must be settled before the insert"
