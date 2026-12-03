"""WEL-100: a parent or a student can submit teacher feedback.

The platform advertised teacher feedback with a principal screen to read it and
no way for anyone to send any, so Teacher Feedback could never fill up. The
missing half was the portals' My Teachers page, which now offers "Rate"
(packages/shared-ui/src/my-teachers.tsx) and POSTs here.

These tests pin the contract that page depends on: submitting is open to the
roles that can message (every parent and student), reading stays staff-only, and
the body the page sends validates. If submitting is ever tightened to
COMM_ANNOUNCE — the permission the read side uses — the Rate button starts
returning 403 for everyone it is shown to, and that is what fails here first.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes.teacher_feedback import _review, _submit  # noqa: E402
from app.schemas import TeacherFeedbackCreate  # noqa: E402
from pydantic import ValidationError  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Principal, Role  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"
TEACHER = "22222222-2222-2222-2222-222222222222"


def _caller(role: Role) -> Principal:
    """A signed-in caller of that role, with exactly that role's grants."""
    return Principal(
        user_id="33333333-3333-3333-3333-333333333333",
        school_id=SCHOOL,
        role=role,
        permissions=frozenset(ROLE_PERMISSIONS[role]),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("role", [Role.PARENT, Role.STUDENT])
async def test_wel_100_parent_and_student_may_submit_feedback(role):
    caller = _caller(role)
    assert await _submit(principal=caller) is caller


@pytest.mark.asyncio
@pytest.mark.parametrize("role", [Role.PARENT, Role.STUDENT])
async def test_wel_100_parent_and_student_may_not_read_feedback(role):
    # Feedback names a person: only staff list it, or every parent would read
    # what every other parent wrote. The portals therefore never list, and
    # "Rated" on the page is only what this visit sent.
    with pytest.raises(ForbiddenError):
        await _review(principal=_caller(role))


@pytest.mark.asyncio
async def test_wel_100_principal_still_reads_feedback():
    caller = _caller(role=Role.PRINCIPAL)
    assert await _review(principal=caller) is caller


@pytest.mark.parametrize("role", ["parent", "student"])
@pytest.mark.parametrize(
    "category", ["general", "teaching", "communication", "fairness", "support"]
)
def test_wel_100_accepts_what_the_rate_form_sends(role, category):
    # Every option the Rate dialog offers, with the comment it may leave out.
    body = TeacherFeedbackCreate(
        teacher_id=TEACHER, rating=4, submitter_role=role, category=category, comment=None
    )
    assert body.rating == 4
    assert body.submitter_role == role
    assert body.category == category


def test_wel_100_rating_stays_within_one_to_five():
    # The dialog cannot send these; a hand-made request must not get through.
    for bad in (0, 6):
        with pytest.raises(ValidationError):
            TeacherFeedbackCreate(teacher_id=TEACHER, rating=bad, submitter_role="parent")
