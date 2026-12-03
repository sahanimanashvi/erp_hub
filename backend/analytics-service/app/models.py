"""Reports persistence models — templates, jobs, schedules, and the report audit
trail. analytics-service is otherwise a read-only HTTP aggregator; these are the
only tables it owns. All four are tenant-scoped (RLS): ``school_id`` set = a
school report; ``school_id`` NULL + ``platform_scope`` = a Super-Admin platform
report. Cross-service references (users) are plain UUIDs, no FK.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from skolar_common.database import Base
from sqlalchemy import Boolean, DateTime, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column


class _Timestamped:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class ReportTemplate(_Timestamped, Base):
    __tablename__ = "report_templates"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    report_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    owner_user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    school_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    platform_scope: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    filters_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    columns_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    visibility: Mapped[str] = mapped_column(String(16), default="private", nullable=False)


class ReportJob(_Timestamped, Base):
    """A report generation / export job. ``status``: draft | processing | ready |
    failed | scheduled | expired."""

    __tablename__ = "report_jobs"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    report_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    requested_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    school_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    platform_scope: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="ready", nullable=False)
    filters_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    export_format: Mapped[str] = mapped_column(String(12), default="csv", nullable=False)
    file_name: Mapped[str | None] = mapped_column(String(200))
    file_content: Mapped[str | None] = mapped_column(Text)  # generated export payload (CSV text)
    error_message: Mapped[str | None] = mapped_column(String(400))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ScheduledReport(_Timestamped, Base):
    """A recurring report delivery. ``frequency``: daily | weekly | monthly.
    ``status``: active | paused."""

    __tablename__ = "scheduled_reports"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    report_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    created_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    school_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    platform_scope: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    filters_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    frequency: Mapped[str] = mapped_column(String(12), default="weekly", nullable=False)
    recipients_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    export_format: Mapped[str] = mapped_column(String(12), default="pdf", nullable=False)
    next_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(12), default="active", nullable=False)

    # The runner regenerates the report as the person who scheduled it, so it
    # needs the role they held — the token it mints carries this, and RLS and
    # permissions downstream are enforced against it exactly as for a live
    # request. Without it a scheduled run could not be scoped at all.
    created_by_role: Mapped[str | None] = mapped_column(String(32))

    # Outcome of the last run, so a schedule that is silently failing is visible
    # in the UI instead of just showing a next_run_at that keeps sliding.
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_status: Mapped[str | None] = mapped_column(String(16))   # ok | partial | failed
    last_error: Mapped[str | None] = mapped_column(Text)


class ReportAuditLog(_Timestamped, Base):
    """Report generation / export / schedule audit trail."""

    __tablename__ = "report_audit_logs"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    actor_role: Mapped[str | None] = mapped_column(String(32))
    action: Mapped[str] = mapped_column(String(48), nullable=False)  # report.generated | report.exported | ...
    report_key: Mapped[str | None] = mapped_column(String(80))
    school_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    platform_scope: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    metadata_: Mapped[dict | None] = mapped_column("metadata", JSONB)
    ip_address: Mapped[str | None] = mapped_column(String(64))
