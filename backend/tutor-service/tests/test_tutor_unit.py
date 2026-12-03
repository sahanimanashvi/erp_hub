"""Unit tests: schema validation + serialization. (RLS/CRUD proven live.)"""

from __future__ import annotations

import os
import uuid
from decimal import Decimal

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.serialize import orm_to_dict  # noqa: E402
from app.models import TutorProfile  # noqa: E402
from app.schemas import (  # noqa: E402
    BookingCreate,
    BookingStatusUpdate,
    ProfileCreate,
    ReviewCreate,
)
from pydantic import ValidationError  # noqa: E402


def test_profile_mode_validation():
    with pytest.raises(ValidationError):
        ProfileCreate(display_name="Ravi", mode="hybrid")
    assert ProfileCreate(display_name="Ravi", mode="both").mode == "both"


def test_profile_rate_non_negative():
    with pytest.raises(ValidationError):
        ProfileCreate(display_name="Ravi", hourly_rate=Decimal("-5"))
    p = ProfileCreate(display_name="Ravi", subjects=["Math", "Physics"], hourly_rate=Decimal("500"))
    assert p.subjects == ["Math", "Physics"]


def test_booking_duration_bounds():
    base = dict(tutor_profile_id="p", subject="Math", scheduled_at="2026-08-01T10:00:00Z")
    with pytest.raises(ValidationError):
        BookingCreate(**base, duration_mins=5)
    with pytest.raises(ValidationError):
        BookingCreate(**base, duration_mins=999)
    assert BookingCreate(**base, duration_mins=90).duration_mins == 90


def test_booking_status_enum():
    with pytest.raises(ValidationError):
        BookingStatusUpdate(status="requested")  # not a valid *transition* target
    assert BookingStatusUpdate(status="accepted").status == "accepted"


def test_review_rating_bounds():
    with pytest.raises(ValidationError):
        ReviewCreate(rating=0)
    with pytest.raises(ValidationError):
        ReviewCreate(rating=6)
    assert ReviewCreate(rating=5).rating == 5


def test_orm_to_dict_stringifies_uuids():
    p = TutorProfile(id=uuid.uuid4(), school_id=uuid.uuid4(), user_id=uuid.uuid4(),
                     display_name="Ravi", subjects=["Math"], hourly_rate=Decimal("400"),
                     experience_years=5, mode="online", is_active=True,
                     rating_avg=Decimal("0"), rating_count=0)
    d = orm_to_dict(p)
    assert isinstance(d["id"], str)
    assert isinstance(d["user_id"], str)
    assert d["city"] is None
    assert d["display_name"] == "Ravi"
