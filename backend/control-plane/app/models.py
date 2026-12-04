"""Control-plane models — platform-wide, never tenant-scoped (no RLS).

* ``Deployment``   a school server ("cell"): where it is and how to reach it.
* ``Plan``         a subscription plan, including what AI it carries.
* ``CpSchool``     the directory: every school on every server, its plan and
                   subscription, and any AI overrides.
* ``SchoolPayment`` what a school has paid the platform for its subscription,
                   one row per payment, entered by the super admin.
* ``AiModel`` / ``AiRoute`` / ``ProviderKey``   which model answers which
                   feature, at what price, with whose key.
* ``AiUsageEvent`` one row per AI call through the gateway — the ledger behind
                   usage per school, per user and per feature.
* ``LoginRoute``   email -> server, learnt from successful lookups, so the
                   central sign-in page need not ask every server every time.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from skolar_common.database import Base
from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column


class _Stamped:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class Deployment(_Stamped, Base):
    __tablename__ = "cp_deployments"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    # shared: several schools; dedicated: one school on its own server.
    kind: Mapped[str] = mapped_column(String(16), default="shared", nullable=False)
    region: Mapped[str | None] = mapped_column(String(60))
    # Where the control plane reaches the server's backend (private address is fine).
    api_url: Mapped[str] = mapped_column(String(300), nullable=False)
    # Where people reach it: "<sub>.<portal_domain>" per portal, unless overridden.
    portal_domain: Mapped[str | None] = mapped_column(String(200))
    portal_urls: Mapped[dict | None] = mapped_column(JSONB)
    # active | draining (no new schools) | disabled (no traffic)
    status: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    secret_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    secret_enc: Mapped[str] = mapped_column(Text, nullable=False)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    health: Mapped[dict | None] = mapped_column(JSONB)


class Plan(_Stamped, Base):
    __tablename__ = "cp_plans"

    code: Mapped[str] = mapped_column(String(16), primary_key=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    # Minor currency unit per month (paise for INR); per student when price_per_student.
    price_monthly: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    price_per_student: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    ai_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Feature groups the plan includes; empty = every AI feature.
    ai_features: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    # ERP modules the plan includes (skolar_common.modules). NULL = every module,
    # including ones added later; [] = the core ERP only.
    modules: Mapped[list | None] = mapped_column(JSONB(none_as_null=True))
    # Tokens a month, per school and per person; -1 = no limit, chosen on
    # purpose (see policy.DEFAULT_MONTHLY_TOKENS and migration 0005).
    ai_monthly_tokens: Mapped[int] = mapped_column(BigInteger, default=5_000_000, nullable=False)
    ai_user_monthly_tokens: Mapped[int] = mapped_column(BigInteger, default=200_000, nullable=False)
    # Free assistant chats per person before the upgrade prompt; 0 = no trial.
    ai_trial_chats: Mapped[int] = mapped_column(Integer, default=4, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    sort: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class CpSchool(_Stamped, Base):
    __tablename__ = "cp_schools"

    # The school's id on its own server — the same uuid everywhere.
    school_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    deployment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("cp_deployments.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    slug: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", nullable=False)
    plan_code: Mapped[str] = mapped_column(
        String(16), ForeignKey("cp_plans.code", ondelete="RESTRICT"), nullable=False
    )
    # trialing | active | past_due | cancelled | expired
    subscription_status: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    period_start: Mapped[date | None] = mapped_column(Date)
    period_end: Mapped[date | None] = mapped_column(Date)
    # NULL = take the plan's value.
    ai_enabled_override: Mapped[bool | None] = mapped_column(Boolean)
    ai_monthly_tokens_override: Mapped[int | None] = mapped_column(BigInteger)
    ai_user_monthly_tokens_override: Mapped[int | None] = mapped_column(BigInteger)
    notes: Mapped[str | None] = mapped_column(Text)
    students: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    staff: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # When the policy was last pushed to the school's server, and whether it took.
    pushed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    push_error: Mapped[str | None] = mapped_column(Text)


class SchoolPayment(_Stamped, Base):
    """One payment a school made to the platform, recorded by a super admin.

    Amounts are in minor units (paise), as plan prices are. The period is what
    the payment pays for; recording one can move the school's subscription on
    to the end of it (see the payments route). Never shown to the school.
    """

    __tablename__ = "cp_school_payments"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("cp_schools.school_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    amount: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)
    paid_on: Mapped[date] = mapped_column(Date, nullable=False)
    period_start: Mapped[date | None] = mapped_column(Date)
    period_end: Mapped[date | None] = mapped_column(Date)
    method: Mapped[str] = mapped_column(String(16), default="bank", nullable=False)
    reference: Mapped[str | None] = mapped_column(String(120))
    note: Mapped[str | None] = mapped_column(Text)
    recorded_by: Mapped[str | None] = mapped_column(String(320))


class AiModel(_Stamped, Base):
    __tablename__ = "cp_ai_models"
    __table_args__ = (UniqueConstraint("provider", "model", name="uq_cp_ai_model"),)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    provider: Mapped[str] = mapped_column(String(16), nullable=False)  # openai | gemini | anthropic
    model: Mapped[str] = mapped_column(String(100), nullable=False)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    # USD per million tokens. 0 until an operator enters the real rate: the
    # dashboard must never show an invented cost.
    input_price_per_m: Mapped[float] = mapped_column(Numeric(12, 4), default=0, nullable=False)
    output_price_per_m: Mapped[float] = mapped_column(Numeric(12, 4), default=0, nullable=False)
    vision: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class AiRoute(_Stamped, Base):
    __tablename__ = "cp_ai_routes"

    # A feature group (assistant, quiz, …) or "default".
    feature: Mapped[str] = mapped_column(String(40), primary_key=True)
    primary_model_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cp_ai_models.id", ondelete="RESTRICT"), nullable=False
    )
    fallback_model_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cp_ai_models.id", ondelete="SET NULL")
    )


class ProviderKey(_Stamped, Base):
    __tablename__ = "cp_provider_keys"

    provider: Mapped[str] = mapped_column(String(16), primary_key=True)
    key_enc: Mapped[str] = mapped_column(Text, nullable=False)
    base_url: Mapped[str | None] = mapped_column(String(300))


class AiUsageEvent(Base):
    """Append-only: one row per call through the gateway."""

    __tablename__ = "cp_ai_usage"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )
    deployment_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    school_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    user_id: Mapped[str | None] = mapped_column(String(64))
    user_role: Mapped[str | None] = mapped_column(String(40))
    user_email: Mapped[str | None] = mapped_column(String(320))
    feature: Mapped[str] = mapped_column(String(64), nullable=False)
    feature_group: Mapped[str] = mapped_column(String(40), nullable=False)
    provider: Mapped[str | None] = mapped_column(String(16))
    model: Mapped[str | None] = mapped_column(String(100))
    tokens_in: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    tokens_out: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Millionths of a US dollar.
    cost_micros: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)  # ok | error | refused
    error: Mapped[str | None] = mapped_column(Text)


class LoginRoute(Base):
    __tablename__ = "cp_login_routes"

    email: Mapped[str] = mapped_column(String(320), primary_key=True)
    deployment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("cp_deployments.id", ondelete="CASCADE"),
        primary_key=True,
    )
    memberships: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
