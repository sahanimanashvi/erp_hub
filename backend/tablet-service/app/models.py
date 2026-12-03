"""Skolar Bot tablets: the tablets a school has connected, the codes that connect
them, and the school's app list.

Tenant-scoped (RLS by school_id). A tablet never holds a person's login: it holds
its own random token, stored here only as a sha256 hash. Home (B2C) tablets belong
to the "Skolar Home" school, so they need no separate owner column.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from skolar_common.database import Base
from skolar_common.models import TenantModel
from sqlalchemy import Boolean, Date, DateTime, Integer, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column


class Tablet(TenantModel):
    __tablename__ = "tablets"

    name: Mapped[str] = mapped_column(String(120), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    model: Mapped[str | None] = mapped_column(String(120))
    serial: Mapped[str | None] = mapped_column(String(120))
    android_version: Mapped[str | None] = mapped_column(String(32))
    launcher_version: Mapped[str | None] = mapped_column(String(32))
    # package -> versionCode, as last reported.
    apps: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    battery: Mapped[int | None] = mapped_column(Integer)
    charging: Mapped[bool | None] = mapped_column(Boolean)
    push_token: Mapped[str | None] = mapped_column(String(512))
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    enrolled_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # The child who uses it (one tablet, one child). Set when a parent claims it.
    student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    # Disconnected tablets keep their row (history); their token stops working.
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The parent's screen time for this tablet (see app/settings_rules.py); {} = none set.
    settings: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    # Minutes the tablet counted today, on its own date.
    used_today_min: Mapped[int | None] = mapped_column(Integer)
    used_date: Mapped[date | None] = mapped_column(Date)


class TabletEnrollCode(TenantModel):
    """One QR code from "Add tablets". Reusable until it expires or runs out, so a
    school can connect a whole class with one code."""

    __tablename__ = "tablet_enroll_codes"

    code_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    max_uses: Mapped[int] = mapped_column(Integer, nullable=False)
    uses: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class TabletPairing(Base):
    """A tablet showing its pairing QR, waiting for a parent to scan it. No school
    yet, so not tenant-scoped; no personal data; lives 15 minutes."""

    __tablename__ = "tablet_pairings"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    code_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    model: Mapped[str | None] = mapped_column(String(120))
    serial: Mapped[str | None] = mapped_column(String(120))
    android_version: Mapped[str | None] = mapped_column(String(32))
    launcher_version: Mapped[str | None] = mapped_column(String(32))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class TabletSettings(TenantModel):
    """The school's tablet app list. No row = tablets keep their built-in list."""

    __tablename__ = "tablet_settings"
    __table_args__ = (UniqueConstraint("school_id", name="uq_tablet_settings_school"),)

    apps: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
