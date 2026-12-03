"""auth-service models — global identity (NOT tenant-scoped, so no RLS).

- ``User``: one identity per person. Password is nullable (OAuth-only users).
- ``RefreshToken``: one row per issued refresh token, tracked by ``jti`` so we
  can rotate on use and detect reuse of an already-rotated token (theft signal).
"""

from __future__ import annotations

import uuid
from datetime import datetime

from skolar_common.database import Base
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
        nullable=False,
    )


class User(TimestampMixin, Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    # Null for users who only sign in via OAuth.
    hashed_password: Mapped[str | None] = mapped_column(String(255), nullable=True)
    full_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)

    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_superadmin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    # "local" | "google" | "microsoft" — how the account was first created.
    auth_provider: Mapped[str] = mapped_column(String(32), default="local", nullable=False)

    # The school that issued this login, if a school did. Only that school may
    # reset its password, change its email or delete it, and only while the
    # login is used at no other school (app/login_owner.py). Null for self
    # sign-ups, OAuth logins and platform admins.
    managed_by_school_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True, index=True
    )

    refresh_tokens: Mapped[list[RefreshToken]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class RefreshToken(TimestampMixin, Base):
    __tablename__ = "refresh_tokens"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    jti: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False,
        index=True,
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # jti of the token that replaced this one (set on rotation) — enables reuse detection.
    replaced_by: Mapped[str | None] = mapped_column(String(64), nullable=True)

    user: Mapped[User] = relationship(back_populates="refresh_tokens")


class DemoVisitor(TimestampMixin, Base):
    """Someone who asked to try the demo, and the identity we meter them by.

    The demo signs everyone into ONE seeded account, which is right for showing
    the product and useless for telling two people apart: every visitor is the
    same ``user_id``, so the AI's four free credits would be four credits for the
    entire internet between them.

    This is the row that makes a visitor a person. They give a name and an email
    at the door, we mint them a token whose subject is THIS row's id, and every
    request they make afterwards carries it. The portal login underneath is
    untouched — they still sign into the shared demo account, and it still grants
    exactly the access it always did.

    So the row does two jobs at once, which is why it is worth a table rather
    than a cookie: it separates one visitor's credits from another's, and it is
    the list of who has been trying the product.
    """

    __tablename__ = "demo_visitors"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    # Lower-cased on the way in so "A@x.com" and "a@x.com" are one visitor and
    # not two sets of free credits.
    email: Mapped[str] = mapped_column(String(320), nullable=False, unique=True, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(32))
    school_name: Mapped[str | None] = mapped_column(String(200))
    # How they identified themselves: "form" | "google".
    source: Mapped[str] = mapped_column(String(16), default="form", nullable=False)
    # Returning visitors are the interesting ones, so count them rather than
    # only keeping a first-seen date.
    visits: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
