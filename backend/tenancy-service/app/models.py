"""Tenancy domain models: School and Membership.

- ``School`` is the tenant root. It is NOT itself RLS-scoped by school_id
  (it *is* the school), but is guarded at the API/permission layer.
- ``Membership`` links a user (owned by auth-service) to a school with a role.
  It IS tenant-scoped: it carries ``school_id`` and RLS applies.

Note: in a microservices model, auth-service owns the ``users`` table. Here we
store only ``user_id`` as a plain UUID reference (no cross-service FK).
"""

from __future__ import annotations

import uuid
from datetime import datetime

from skolar_common.database import Base
from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
        nullable=False,
    )


class School(TimestampMixin, Base):
    __tablename__ = "schools"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    slug: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", nullable=False)
    # Subscription plan: basic | premium | enterprise (Module 20).
    plan: Mapped[str] = mapped_column(String(16), default="basic", nullable=False)
    # Contact + location, captured on the Add-School form. These were collected
    # and then discarded, which is why every tenant profile showed "—" for a
    # phone and address someone had actually typed.
    phone: Mapped[str | None] = mapped_column(String(32))
    city: Mapped[str | None] = mapped_column(String(120))
    address: Mapped[str | None] = mapped_column(String(500))
    # What the central control plane last set for this school's AI: enabled,
    # features, token allowances, trial chats (see migration 0008). NULL = never
    # set, which keeps the behaviour from before plans carried AI.
    ai_policy: Mapped[dict | None] = mapped_column(JSONB)
    # The ERP modules the control plane's plan gives this school (keys from
    # skolar_common.modules; migration 0009). NULL = every module.
    modules: Mapped[list | None] = mapped_column(JSONB(none_as_null=True))
    # "school" or "college", chosen by the super admin (migration 0010). It decides
    # which ERP every portal shows.
    institution_type: Mapped[str] = mapped_column(String(10), nullable=False, default="school", server_default="school")
    # The examination board this school teaches, as a content-bank board code
    # ("cbse", "cisce"). It is what connects the school to the shared syllabus
    # index and notes; unset, the school simply gets no bank.
    board: Mapped[str | None] = mapped_column(String(32))


class ActivityLog(TimestampMixin, Base):
    """Platform-level audit trail of super-admin actions. NOT tenant-scoped."""

    __tablename__ = "activity_logs"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    actor_email: Mapped[str | None] = mapped_column(String(320))
    action: Mapped[str] = mapped_column(String(64), nullable=False)   # e.g. school.created
    target_type: Mapped[str | None] = mapped_column(String(32))       # school | membership | user
    target_id: Mapped[str | None] = mapped_column(String(64))
    detail: Mapped[dict | None] = mapped_column(JSONB)


class PlatformSetting(TimestampMixin, Base):
    """Platform-wide configuration, keyed by name, value held as JSON.

    NOT tenant-scoped — these are settings for the platform itself, so there is
    deliberately no ``school_id`` and no RLS. Only a superadmin may read or
    write them (enforced at the route).

    A JSON value rather than a column per setting: the shape of what the control
    plane wants to keep changes far more often than the table should.
    """

    __tablename__ = "platform_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)


class Membership(TimestampMixin, Base):
    __tablename__ = "memberships"
    __table_args__ = (
        UniqueConstraint("user_id", "school_id", "role", name="uq_user_school_role"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    # Cross-service reference to auth-service's users.id (no DB-level FK).
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", nullable=False)
