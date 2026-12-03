"""Data access for the Reports persistence tables. All queries run under the
RLS-scoped session (get_tenant_db), so a Principal only ever sees their school's
rows and a platform Super Admin (bypass) sees platform rows."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ReportAuditLog, ReportJob, ReportTemplate, ScheduledReport


def _uuid(v) -> uuid.UUID:
    return v if isinstance(v, uuid.UUID) else uuid.UUID(str(v))


class TemplateRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create(self, **kw) -> ReportTemplate:
        row = ReportTemplate(**kw)
        self.session.add(row)
        await self.session.flush()
        await self.session.refresh(row)
        return row

    async def list(self, *, platform_only: bool = False) -> list[ReportTemplate]:
        # A super admin's session bypasses RLS, so without this their list held
        # every school's saved reports as well as the platform's own.
        stmt = select(ReportTemplate)
        if platform_only:
            stmt = stmt.where(ReportTemplate.platform_scope.is_(True))
        res = await self.session.execute(stmt.order_by(ReportTemplate.created_at.desc()).limit(200))
        return list(res.scalars())

    async def get(self, template_id) -> ReportTemplate | None:
        return await self.session.get(ReportTemplate, template_id)

    async def delete(self, row: ReportTemplate) -> None:
        await self.session.delete(row)
        await self.session.flush()


class JobRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create(self, **kw) -> ReportJob:
        row = ReportJob(**kw)
        self.session.add(row)
        await self.session.flush()
        await self.session.refresh(row)
        return row

    async def get(self, job_id: str) -> ReportJob | None:
        return await self.session.get(ReportJob, _uuid(job_id))


class ScheduleRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create(self, **kw) -> ScheduledReport:
        row = ScheduledReport(**kw)
        self.session.add(row)
        await self.session.flush()
        await self.session.refresh(row)
        return row

    async def get(self, sid: str) -> ScheduledReport | None:
        return await self.session.get(ScheduledReport, _uuid(sid))

    async def list(self, *, platform_only: bool = False) -> list[ScheduledReport]:
        # As TemplateRepository.list: a super admin bypasses RLS, so the
        # platform's schedules are picked out explicitly.
        stmt = select(ScheduledReport)
        if platform_only:
            stmt = stmt.where(ScheduledReport.platform_scope.is_(True))
        res = await self.session.execute(stmt.order_by(ScheduledReport.created_at.desc()).limit(200))
        return list(res.scalars())

    async def delete(self, row: ScheduledReport) -> None:
        await self.session.delete(row)
        await self.session.flush()


class AuditRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def record(
        self, *, actor_user_id: str | None, actor_role: str | None, action: str,
        report_key: str | None, school_id: str | None, platform_scope: bool,
        metadata: dict | None = None, ip_address: str | None = None,
    ) -> ReportAuditLog:
        row = ReportAuditLog(
            actor_user_id=_uuid(actor_user_id) if actor_user_id else None,
            actor_role=actor_role, action=action, report_key=report_key,
            school_id=_uuid(school_id) if school_id else None, platform_scope=platform_scope,
            metadata_=metadata or {}, ip_address=ip_address,
            created_at=datetime.now(timezone.utc),
        )
        self.session.add(row)
        await self.session.flush()
        return row

    async def recent(self, *, actor_user_id: str, action: str, report_key: str, since: datetime) -> list[ReportAuditLog]:
        """The same person's same action on the same report since ``since``."""
        res = await self.session.execute(
            select(ReportAuditLog).where(
                ReportAuditLog.actor_user_id == _uuid(actor_user_id),
                ReportAuditLog.action == action,
                ReportAuditLog.report_key == report_key,
                ReportAuditLog.created_at >= since,
            ).order_by(ReportAuditLog.created_at.desc()).limit(20)
        )
        return list(res.scalars())

    async def list(
        self, *, platform_only: bool, limit: int = 100, offset: int = 0,
        key_prefix: str | None = None, since: datetime | None = None, until: datetime | None = None,
        report_key: str | None = None, action: str | None = None,
        report_keys: list[str] | None = None,
    ) -> list[ReportAuditLog]:
        """A page of the log, newest first, optionally for one category's
        reports (``key_prefix`` "overview.") and a date range (BUG-184, BUG-205)."""
        stmt = select(ReportAuditLog)
        if platform_only:
            stmt = stmt.where(ReportAuditLog.platform_scope.is_(True))
        if report_keys is not None:
            # One category's reports by their keys: a category's key is not
            # always its reports' prefix ("staff_hr" holds "staff.*",
            # "communication" holds "comm.*"; Principal BUG-234).
            stmt = stmt.where(ReportAuditLog.report_key.in_(report_keys or [""]))
        elif key_prefix:
            stmt = stmt.where(ReportAuditLog.report_key.like(f"{key_prefix}%"))
        # One report, one kind of action (Principal BUG-286).
        if report_key:
            stmt = stmt.where(ReportAuditLog.report_key == report_key)
        if action:
            stmt = stmt.where(ReportAuditLog.action == action)
        if since is not None:
            stmt = stmt.where(ReportAuditLog.created_at >= since)
        if until is not None:
            stmt = stmt.where(ReportAuditLog.created_at < until)
        stmt = stmt.order_by(ReportAuditLog.created_at.desc()).offset(offset).limit(limit)
        res = await self.session.execute(stmt)
        return list(res.scalars())
