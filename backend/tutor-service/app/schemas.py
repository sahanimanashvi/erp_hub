"""Pydantic contracts for tutor-service."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field

_MODE = r"^(online|in_person|both)$"


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---- Tutor profile ----
class ProfileCreate(BaseModel):
    display_name: str = Field(min_length=2, max_length=120)
    headline: str | None = Field(default=None, max_length=200)
    bio: str | None = None
    subjects: list[str] = Field(default_factory=list)
    hourly_rate: Decimal = Field(default=Decimal("0"), ge=0)
    experience_years: int = Field(default=0, ge=0, le=70)
    mode: str = Field(default="online", pattern=_MODE)
    city: str | None = Field(default=None, max_length=120)


class ProfileUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=2, max_length=120)
    headline: str | None = Field(default=None, max_length=200)
    bio: str | None = None
    subjects: list[str] | None = None
    hourly_rate: Decimal | None = Field(default=None, ge=0)
    experience_years: int | None = Field(default=None, ge=0, le=70)
    mode: str | None = Field(default=None, pattern=_MODE)
    city: str | None = Field(default=None, max_length=120)
    is_active: bool | None = None


class ProfileOut(ORMModel):
    id: str
    user_id: str
    display_name: str
    headline: str | None
    bio: str | None
    subjects: list[str]
    hourly_rate: Decimal
    experience_years: int
    mode: str
    city: str | None
    is_active: bool
    rating_avg: Decimal
    rating_count: int


# ---- Bookings ----
class BookingCreate(BaseModel):
    tutor_profile_id: str
    subject: str = Field(min_length=1, max_length=120)
    scheduled_at: datetime
    duration_mins: int = Field(default=60, ge=15, le=480)
    mode: str = Field(default="online", pattern=_MODE)
    student_id: str | None = None
    notes: str | None = None


class BookingStatusUpdate(BaseModel):
    # requester -> cancelled; tutor -> accepted | declined | completed
    status: str = Field(pattern=r"^(accepted|declined|completed|cancelled)$")


class BookingOut(ORMModel):
    id: str
    tutor_profile_id: str
    requester_id: str
    student_id: str | None
    subject: str
    scheduled_at: datetime
    duration_mins: int
    mode: str
    status: str
    notes: str | None
    price: Decimal | None


# ---- Reviews ----
class ReviewCreate(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str | None = None


class ReviewOut(ORMModel):
    id: str
    booking_id: str
    tutor_profile_id: str
    reviewer_id: str
    rating: int
    comment: str | None
    created_at: datetime
