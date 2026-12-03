"""Home Tutor marketplace models — profiles, bookings, reviews.

Tenant-scoped (RLS): each school runs its own vetted home-tutor pool. References
to users/students are plain UUIDs (cross-service, no DB FK). FKs WITHIN the
marketplace are enforced.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from skolar_common.models import TenantModel
from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship


class TutorProfile(TenantModel):
    """A home tutor's marketplace listing (one per user per school)."""

    __tablename__ = "tutor_profiles"
    __table_args__ = (
        UniqueConstraint("user_id", name="uq_tutor_profile_user"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    headline: Mapped[str | None] = mapped_column(String(200))
    bio: Mapped[str | None] = mapped_column(Text)
    subjects: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    hourly_rate: Mapped[Decimal] = mapped_column(Numeric(8, 2), default=0, nullable=False)
    experience_years: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # mode: online | in_person | both
    mode: Mapped[str] = mapped_column(String(12), default="online", nullable=False)
    city: Mapped[str | None] = mapped_column(String(120))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    rating_avg: Mapped[Decimal] = mapped_column(Numeric(3, 2), default=0, nullable=False)
    rating_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    bookings: Mapped[list[TutorBooking]] = relationship(
        back_populates="profile", cascade="all, delete-orphan"
    )


class TutorBooking(TenantModel):
    """A session request from a student/parent to a tutor."""

    __tablename__ = "tutor_bookings"

    tutor_profile_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tutor_profiles.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    requester_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    subject: Mapped[str] = mapped_column(String(120), nullable=False)
    scheduled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    duration_mins: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    mode: Mapped[str] = mapped_column(String(12), default="online", nullable=False)
    # status: requested | accepted | declined | completed | cancelled
    status: Mapped[str] = mapped_column(String(12), default="requested", nullable=False, index=True)
    notes: Mapped[str | None] = mapped_column(Text)
    price: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))

    profile: Mapped[TutorProfile] = relationship(back_populates="bookings")
    review: Mapped[TutorReview | None] = relationship(
        back_populates="booking", cascade="all, delete-orphan", uselist=False
    )


class TutorReview(TenantModel):
    """A rating left by the requester after a completed booking."""

    __tablename__ = "tutor_reviews"
    __table_args__ = (
        UniqueConstraint("booking_id", name="uq_tutor_review_booking"),
    )

    booking_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tutor_bookings.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    tutor_profile_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tutor_profiles.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    reviewer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    rating: Mapped[int] = mapped_column(Integer, nullable=False)
    comment: Mapped[str | None] = mapped_column(Text)

    booking: Mapped[TutorBooking] = relationship(back_populates="review")
