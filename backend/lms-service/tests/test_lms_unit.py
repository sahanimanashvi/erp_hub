"""Unit tests: schema validation + ORM serialization. (RLS/CRUD proven live.)"""

from __future__ import annotations

import os
import uuid
from decimal import Decimal

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.serialize import orm_to_dict  # noqa: E402
from app.models import Course  # noqa: E402
from app.schemas import CourseCreate, ExamCreate, GradeCreate  # noqa: E402
from pydantic import ValidationError  # noqa: E402


def test_orm_to_dict_stringifies_uuids_and_keeps_nulls():
    c = Course(id=uuid.uuid4(), school_id=uuid.uuid4(), section_id=uuid.uuid4(), title="Math")
    d = orm_to_dict(c)
    assert isinstance(d["id"], str)
    assert isinstance(d["section_id"], str)
    assert d["subject_id"] is None  # nullable FK stays None
    assert d["title"] == "Math"


def test_course_title_min_length():
    with pytest.raises(ValidationError):
        CourseCreate(title="M")
    assert CourseCreate(title="Mathematics").title == "Mathematics"


def test_exam_type_validation():
    with pytest.raises(ValidationError):
        ExamCreate(title="T1", exam_type="pop-quiz")
    assert ExamCreate(title="T1", exam_type="final").exam_type == "final"


def test_grade_points_non_negative():
    with pytest.raises(ValidationError):
        GradeCreate(points=Decimal("-1"))
    assert GradeCreate(points=Decimal("87.5")).points == Decimal("87.5")
