"""Security regression: teacher feedback is reviewed by the principal alone.

The list, the summary and the review (PATCH) needed COMM_ANNOUNCE, which every
teacher holds. A teacher could read what families wrote about them and about
colleagues, with the user id of each family who wrote it, and mark it
dismissed before the principal saw it.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from datetime import UTC, datetime

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Principal, Role  # noqa: E402

from app.api.routes import teacher_feedback as tf  # noqa: E402
from app.models import TeacherFeedback  # noqa: E402
from app.schemas import TeacherFeedbackUpdate  # noqa: E402

SCHOOL = str(uuid.uuid4())


def _caller(role: Role) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role,
                     permissions=frozenset(ROLE_PERMISSIONS[role]))


@pytest.mark.parametrize("role", [Role.TEACHER, Role.STAFF, Role.ACCOUNTANT, Role.HR,
                                  Role.PARENT, Role.STUDENT])
def test_nobody_but_the_principal_reviews_feedback(role):
    with pytest.raises(ForbiddenError):
        asyncio.run(tf._review(principal=_caller(role)))


@pytest.mark.parametrize("role", [Role.PRINCIPAL, Role.SUPERADMIN])
def test_the_principal_and_the_platform_admin_do(role):
    assert asyncio.run(tf._review(principal=_caller(role))).role is role


def test_list_summary_and_review_all_use_that_guard():
    for path, method in (("/api/comm/teacher-feedback", "GET"),
                         ("/api/comm/teacher-feedback/summary", "GET"),
                         ("/api/comm/teacher-feedback/{feedback_id}", "PATCH")):
        route = next(r for r in tf.router.routes if r.path == path and method in r.methods)
        assert tf._review in [d.call for d in route.dependant.dependencies], path


def _row():
    return TeacherFeedback(
        id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), teacher_id=uuid.uuid4(),
        submitted_by=uuid.uuid4(), submitter_role="parent", rating=2, category="fairness",
        comment="...", status="new", reviewed_by=None, reviewed_at=None,
        created_at=datetime.now(UTC))


def test_the_review_side_never_names_who_wrote_it(monkeypatch):
    row = _row()

    class _Repo:
        def __init__(self, _db):
            pass

        async def get(self, _id):
            return row

    monkeypatch.setattr(tf, "TeacherFeedbackRepository", _Repo)
    out = asyncio.run(tf.review_feedback(
        str(row.id), TeacherFeedbackUpdate(status="reviewed"),
        principal=_caller(Role.PRINCIPAL), db=object()))
    assert out.submitted_by is None and out.submitter_role == "parent"
    assert out.status == "reviewed"


def test_the_list_never_names_who_wrote_it():
    rows = [_row(), _row()]

    class _Scalars:
        def all(self):
            return rows

    class _Db:
        async def scalar(self, _q):
            return len(rows)

        async def scalars(self, _q):
            return _Scalars()

    from skolar_common.pagination import PaginationParams

    page = asyncio.run(tf.list_feedback(
        pg=PaginationParams(limit=20, offset=0), teacher_id=None, status_filter=None,
        _=_caller(Role.PRINCIPAL), db=_Db()))
    assert [i.submitted_by for i in page.items] == [None, None]
