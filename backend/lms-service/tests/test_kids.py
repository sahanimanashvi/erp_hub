"""Skolar Kids progress — the batch contract and who may send and read it.

The app (skolar-bot, docs/kids-api.md) sends finished steps in batches and
drops from its queue exactly the client_ids it is told were accepted. These pin
the parts of that contract that live here: what a valid batch is, how it maps
to rows, and that the student is always the token's, never the body's.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from dataclasses import dataclass

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import kids  # noqa: E402
from app.schemas import KIDS_BATCH_MAX, KidsAttemptBatch  # noqa: E402
from pydantic import ValidationError  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Permission, Principal, Role  # noqa: E402


def _attempt(**over) -> dict:
    a = {
        "client_id": str(uuid.uuid4()),
        "step_id": "c1-en-6",
        "kind": "poem",
        "score": 3,
        "max_score": 4,
        "stars": 2,
        "duration_ms": 184000,
        "item": None,
        "started_at": "2026-10-24T09:12:03.000Z",
        "finished_at": "2026-10-24T09:15:07.000Z",
    }
    a.update(over)
    return a


def _batch(*attempts, **over) -> dict:
    return {"app_version": "web", "device_id": None, "attempts": list(attempts) or [_attempt()], **over}


def _check(*attempts):
    return kids.check_attempts(KidsAttemptBatch.model_validate(_batch(*attempts)))


def test_the_documented_example_is_valid_and_grade_subject_come_from_step_id():
    good, bad = _check(_attempt(grade="c1", subject="en"))
    assert not bad and (good[0].grade, good[0].subject) == ("c1", "en")
    # The web pages leave grade and subject out.
    good, bad = _check(_attempt())
    assert not bad and (good[0].grade, good[0].subject) == ("c1", "en")


@pytest.mark.parametrize("step_id", ["nur-en-1", "kg-num-12", "c5-hi-9", "c3-en-match"])
def test_every_shape_of_step_id_the_syllabus_uses(step_id):
    good, bad = _check(_attempt(step_id=step_id))
    assert len(good) == 1 and not bad


@pytest.mark.parametrize(
    "over",
    [
        {"step_id": "c6-en-1"},            # no Class 6
        {"step_id": "c1-fr-1"},            # no French in the syllabus
        {"step_id": "c1-en-0"},
        {"stars": 0},                      # finishing always earns a star
        {"stars": 4},
        {"kind": "quiz"},
        {"score": -1},
        {"grade": "c2"},                   # disagrees with step_id
        {"client_id": "not-a-uuid"},
        {"finished_at": "2026-10-24T09:00:00.000Z"},  # before it started
    ],
)
def test_a_malformed_attempt_is_rejected_by_name_and_the_rest_still_go_in(over):
    bad_one = _attempt(**over)
    good, bad = _check(_attempt(), bad_one, _attempt())
    assert len(good) == 2
    assert [r.client_id for r in bad] == [bad_one["client_id"]] and bad[0].reason


def test_an_attempt_with_no_usable_client_id_is_skipped_silently():
    nameless = _attempt(stars=9)
    del nameless["client_id"]
    good, bad = _check(_attempt(), nameless)
    assert len(good) == 1 and bad == []


def test_batches_are_one_to_a_hundred():
    with pytest.raises(ValidationError):
        KidsAttemptBatch.model_validate({"app_version": "web", "attempts": []})
    too_many = [_attempt() for _ in range(KIDS_BATCH_MAX + 1)]
    with pytest.raises(ValidationError):
        KidsAttemptBatch.model_validate(_batch(*too_many))


def test_rows_carry_the_school_and_student_given_not_anything_in_the_body():
    school, student = str(uuid.uuid4()), str(uuid.uuid4())
    body = _batch(_attempt(), app_version="2.0.0", device_id="tab-7")
    body["attempts"][0]["student_id"] = str(uuid.uuid4())   # ignored, never trusted
    batch = KidsAttemptBatch.model_validate(body)
    good, _ = kids.check_attempts(batch)
    rows = kids.attempt_rows(batch, good, school_id=school, student_id=student)
    assert len(rows) == 1
    r = rows[0]
    assert str(r["school_id"]) == school and str(r["student_id"]) == student
    assert r["app_version"] == "2.0.0" and r["device_id"] == "tab-7"
    assert (r["grade"], r["subject"], r["kind"], r["stars"]) == ("c1", "en", "poem", 2)


def _principal(role: Role) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=role,
                     permissions=frozenset(ROLE_PERMISSIONS[role]))


def test_students_can_send_and_read_their_own_and_only_staff_read_others():
    student = _principal(Role.STUDENT)
    assert student.has(Permission.SUBMISSION_WRITE) and student.has(Permission.LMS_READ)
    assert not student.has(Permission.SUBMISSION_READ)
    assert _principal(Role.TEACHER).has(Permission.SUBMISSION_READ)


@dataclass
class _NoStudentDb:
    """A session whose students lookup finds nothing: the caller is not a pupil."""

    async def execute(self, *_a, **_k):
        class _R:
            def first(self):
                return None
        return _R()


def test_a_login_that_is_not_a_student_cannot_send_or_read_mine():
    p = _principal(Role.TEACHER)
    body = KidsAttemptBatch.model_validate(_batch())
    with pytest.raises(ForbiddenError):
        asyncio.run(kids.send_attempts(body, principal=p, db=_NoStudentDb()))
    with pytest.raises(ForbiddenError):
        asyncio.run(kids.my_progress(principal=p, db=_NoStudentDb()))
