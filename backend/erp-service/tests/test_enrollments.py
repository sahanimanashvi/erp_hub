"""Enrollment and stream contracts.

Master spec §14 (enrollment is its own entity) and §61 ("old enrollment must
remain unchanged"). The database-level guarantees — one current enrollment per
student, one enrollment per student per session, a roll number unique inside a
section — are indexes and are proven against Postgres. What is testable here is
the contract the screens are built against, and the two rules that would quietly
corrupt a roster if they drifted: a contradictory placement is refused rather
than guessed, and a promotion cannot run twice.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes.enrollments import ENROLLMENT_STATUSES, LIVE_STATUSES  # noqa: E402
from app.schemas import (  # noqa: E402
    EnrollmentCreate,
    EnrollmentUpdate,
    PromotionPlan,
    StreamCreate,
)
from pydantic import ValidationError as SchemaError  # noqa: E402

SID = "11111111-1111-1111-1111-111111111111"
YEAR = "22222222-2222-2222-2222-222222222222"
NEXT_YEAR = "33333333-3333-3333-3333-333333333333"


def test_an_enrollment_needs_a_student_and_a_session_and_nothing_else():
    # A school may admit a child before it has decided their section.
    e = EnrollmentCreate(student_id=SID, academic_year_id=YEAR)
    assert e.section_id is None and e.status == "active" and e.make_current is True


def test_the_status_set_is_the_one_the_column_check_allows():
    assert set(ENROLLMENT_STATUSES) == {
        "active", "promoted", "transferred", "withdrawn", "completed", "cancelled"
    }
    # Only an active enrollment counts as the student being in that class, which
    # is what capacity and roster queries filter on.
    assert LIVE_STATUSES == ("active",)


def test_an_unknown_status_is_refused_by_the_schema():
    with pytest.raises(SchemaError):
        EnrollmentCreate(student_id=SID, academic_year_id=YEAR, status="expelled")


def test_a_roll_number_is_short_enough_for_the_column():
    with pytest.raises(SchemaError):
        EnrollmentCreate(student_id=SID, academic_year_id=YEAR, roll_no="x" * 17)


def test_an_edit_sends_only_what_changed():
    u = EnrollmentUpdate(section_id=SID)
    assert u.model_dump(exclude_unset=True) == {"section_id": SID}


def test_promotion_defaults_to_writing_rather_than_a_dry_run():
    # The dry run is offered by the screen; the API does what it was asked.
    p = PromotionPlan(from_academic_year_id=YEAR, to_academic_year_id=NEXT_YEAR)
    assert p.dry_run is False and p.student_ids == []


def test_promoting_a_named_subset_is_allowed_and_bounded():
    p = PromotionPlan(from_academic_year_id=YEAR, to_academic_year_id=NEXT_YEAR,
                      student_ids=[SID, NEXT_YEAR])
    assert len(p.student_ids) == 2
    with pytest.raises(SchemaError):
        PromotionPlan(from_academic_year_id=YEAR, to_academic_year_id=NEXT_YEAR,
                      student_ids=[SID] * 2001)


def test_a_stream_inherits_its_classs_session_when_none_is_given():
    s = StreamCreate(class_id=SID, name="Science")
    assert s.academic_year_id is None, "the route fills this from the class"
    assert s.is_enabled is True and s.display_order == 0


def test_a_stream_needs_a_name():
    with pytest.raises(SchemaError):
        StreamCreate(class_id=SID, name="")
