"""The scheduled-reports runner.

``scheduled_reports`` rows have been written since the Reports module shipped,
and ``next_run_at`` was set on every create and update — but nothing ever read
it. There was no worker, no cron, no task. "Schedule Report" stored a row, the
UI said "Report scheduled", and the next-run time slid past in silence: no
report was generated and no recipient was ever mailed.

This is that missing half. Every tick it claims the schedules that are due,
regenerates each one, stores the result as a report job (so it is downloadable
exactly like a manual export), mails the CSV to the recipients, and writes an
audit row. Then it advances ``next_run_at``.

Two design points worth stating:

*Authority.* A run has no HTTP request behind it, and the whole engine works by
forwarding the caller's token so that RLS and permissions apply downstream. So
the runner mints a short-lived token for the user who created the schedule,
carrying the role they held. A scheduled run therefore sees exactly what that
person would see — no more. It is not a privileged back door, and a schedule
created by a principal cannot read another school.

*Delivery.* Through Microsoft Graph when it is configured (``GRAPH_*``, the
same mailbox as sign-in and enquiry mail), else SMTP. If neither is configured, or some recipients fail,
the run is recorded as ``partial`` — generated, not delivered — never as ``ok``.
The point of this module is to stop the product claiming things it did not do.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import httpx
from skolar_common import graph_mail
from skolar_common.database import tenant_session
from skolar_common.logging import get_logger
from skolar_common.mailer import Attachment, SmtpConfig, send_email
from skolar_common.security import create_token
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import ReportJob, ScheduledReport
from app.reports import catalog as catalog_mod
from app.reports import engine, pdf, scheduling, xlsx
from app.repositories import AuditRepository
from app.settings import AnalyticsSettings

log = get_logger("reports.runner")

_FREQUENCY_DAYS = {"daily": 1, "weekly": 7, "monthly": 30}


def next_run_after(frequency: str, *, now: datetime) -> datetime:
    """The next occurrence strictly after ``now``.

    Adding one interval to the *old* ``next_run_at`` would make a schedule that
    was paused, or a service that was down for a week, fire repeatedly to catch
    up on runs nobody wants. A missed window is skipped, not replayed.
    """
    return now + timedelta(days=_FREQUENCY_DAYS.get(frequency, 7))


def smtp_config(settings: AnalyticsSettings) -> SmtpConfig:
    return SmtpConfig(
        host=settings.smtp_host, port=settings.smtp_port, user=settings.smtp_user,
        password=settings.smtp_password, from_addr=settings.smtp_from,
        from_name=settings.smtp_from_name,
    )


def mail_configured(settings: AnalyticsSettings) -> bool:
    """Whether this deployment can send mail at all: Graph or SMTP."""
    return graph_mail.enabled() or smtp_config(settings).configured


async def _send_one(cfg: SmtpConfig, *, to: str, subject: str, body: str,
                    attachment: Attachment) -> bool:
    """Graph first; SMTP when Graph is not configured or its send failed
    (``send_email`` itself returns False when SMTP is not configured). Both log
    their own failures and never raise."""
    if graph_mail.enabled() and await asyncio.to_thread(
        graph_mail.send, to, subject, body, attachments=(attachment,),
    ):
        return True
    return await send_email(cfg, to=to, subject=subject, body=body, attachments=(attachment,))


def mint_token(settings: AnalyticsSettings, row: ScheduledReport) -> str:
    """A short-lived access token for the schedule's creator.

    Same claim shape auth-service issues (``sub``/``sch``/``role``), so every
    downstream service treats it as an ordinary request from that user.
    """
    claims: dict = {}
    if row.created_by_role:
        claims["role"] = row.created_by_role
    if row.school_id is not None:
        claims["sch"] = str(row.school_id)
    return create_token(
        subject=str(row.created_by), secret=settings.jwt_secret_key,
        algorithm=settings.jwt_algorithm,
        expires_delta=timedelta(minutes=settings.reports_scheduler_token_minutes),
        token_type="access", extra_claims=claims,
    )


async def creator_refusal(db: AsyncSession, row: ScheduledReport) -> str | None:
    """Why this schedule may no longer run as its creator, or None.

    The token is minted from the role saved when the schedule was made. Without
    this check a principal who left the school (or was moved to a lesser role),
    or a super admin who no longer is one, went on receiving that school's — or
    every school's — data by email for as long as the schedule existed. Checked
    against the login and its CURRENT membership on every run.
    """
    login = (await db.execute(
        text("SELECT is_active, is_superadmin FROM users WHERE id = :u"), {"u": row.created_by},
    )).first()
    if login is None or not login.is_active:
        return "The person who set up this schedule no longer has an active login."
    if row.school_id is None:
        if not login.is_superadmin:
            return "The person who set up this platform schedule is no longer a platform admin."
        return None
    held = (await db.execute(
        text(
            "SELECT 1 FROM memberships WHERE user_id = :u AND school_id = :s "
            "AND status = 'active' AND (CAST(:r AS text) IS NULL OR role = :r) LIMIT 1"
        ),
        {"u": row.created_by, "s": row.school_id, "r": row.created_by_role},
    )).first()
    if held is None:
        return ("The person who set up this schedule no longer holds that role in this "
                "school, so it was paused. Someone with access can set it up again.")
    return None


async def due_schedules(db: AsyncSession, *, now: datetime) -> list[ScheduledReport]:
    res = await db.execute(
        select(ScheduledReport)
        .where(ScheduledReport.status == "active", ScheduledReport.next_run_at <= now)
        .order_by(ScheduledReport.next_run_at)
        .limit(50)
    )
    return list(res.scalars())


async def deliver(
    settings: AnalyticsSettings, row: ScheduledReport, *, file_name: str, csv_text: str,
    content: str | bytes | None = None, mime_type: str = "text/csv",
) -> tuple[int, int]:
    """Mail the report (CSV, or ``content`` of ``mime_type``) to every recipient.
    Returns (sent, total)."""
    recipients = [r for r in (row.recipients_json or []) if isinstance(r, str) and r.strip()]
    if not recipients:
        return 0, 0
    cfg = smtp_config(settings)
    body = (
        f"Your scheduled report “{row.name}” is attached.\n\n"
        f"Report: {row.report_key}\n"
        f"Frequency: {row.frequency}\n\n"
        "This message was generated automatically by Skolar."
    )
    attachment = Attachment(filename=file_name, content=csv_text if content is None else content, mime_type=mime_type)
    results = await asyncio.gather(*[
        _send_one(cfg, to=to, subject=f"Skolar report: {row.name}",
                  body=body, attachment=attachment)
        for to in recipients
    ])
    return sum(1 for ok in results if ok), len(recipients)


async def run_one(
    client: httpx.AsyncClient, settings: AnalyticsSettings, db: AsyncSession,
    row: ScheduledReport, *, now: datetime,
) -> str:
    """Generate, store, deliver and record one schedule. Returns its status."""
    report = catalog_mod.get_report(row.report_key)
    if report is None:
        # The catalog changed under a saved schedule. Stop it rather than
        # failing forever in the background where nobody sees it.
        row.status = "invalid"
        row.last_run_at, row.last_status = now, "failed"
        row.last_error = f"Unknown report '{row.report_key}' — it is no longer in the catalog."
        return "failed"

    refusal = await creator_refusal(db, row)
    if refusal is not None:
        # Paused, not failed: nothing is generated or sent as someone who no
        # longer has the access the schedule was created with.
        row.status = "paused"
        row.last_run_at, row.last_status, row.last_error = now, "failed", refusal
        await AuditRepository(db).record(
            actor_user_id=row.created_by, actor_role=row.created_by_role or "scheduler",
            action="report.schedule_paused", report_key=row.report_key, school_id=row.school_id,
            platform_scope=row.platform_scope,
            metadata={"schedule": str(row.id), "reason": refusal}, ip_address=None,
        )
        return "failed"

    token = mint_token(settings, row)
    result = await engine.generate(
        client, settings, report=report, token=token,
        school_id=str(row.school_id) if row.school_id else None,
        filters=row.filters_json or {}, generated_by=row.created_by_role or "scheduler",
    )
    csv_text = engine.to_csv(result)
    file_name = f"{report.key.replace('.', '_')}-{now:%Y%m%d}.csv"

    db.add(ReportJob(
        report_key=report.key, requested_by=row.created_by, school_id=row.school_id,
        platform_scope=row.platform_scope, status="ready", filters_json=row.filters_json or {},
        export_format="csv", file_name=file_name, file_content=csv_text, completed_at=now,
    ))

    # The format the school chose: a real .xlsx for Excel, a real PDF for PDF
    # (BUG-185), else CSV.
    if row.export_format == "excel":
        sent, total = await deliver(
            settings, row, file_name=file_name[:-4] + ".xlsx", csv_text=csv_text,
            content=xlsx.from_report(result), mime_type=xlsx.MIME,
        )
    elif row.export_format == "pdf":
        sent, total = await deliver(
            settings, row, file_name=file_name[:-4] + ".pdf", csv_text=csv_text,
            content=pdf.from_report(result), mime_type=pdf.MIME,
        )
    else:
        sent, total = await deliver(settings, row, file_name=file_name, csv_text=csv_text)
    if total == 0:
        status, error = "partial", "No recipients on this schedule — the report was generated but not sent."
    elif sent == 0:
        status, error = "partial", (
            "Report generated but not delivered: e-mail is not configured on this deployment."
            if not mail_configured(settings) else
            f"Report generated but delivery failed for all {total} recipient(s)."
        )
    elif sent < total:
        status, error = "partial", f"Delivered to {sent} of {total} recipients."
    else:
        status, error = "ok", None

    row.last_run_at, row.last_status, row.last_error = now, status, error
    await AuditRepository(db).record(
        actor_user_id=row.created_by, actor_role=row.created_by_role or "scheduler",
        action="report.schedule_run", report_key=report.key, school_id=row.school_id,
        platform_scope=row.platform_scope,
        metadata={"schedule": str(row.id), "delivered": sent, "recipients": total, "status": status},
        ip_address=None,
    )
    return status


async def tick(
    client: httpx.AsyncClient, settings: AnalyticsSettings,
    session_factory: async_sessionmaker[AsyncSession], *, now: datetime | None = None,
) -> int:
    """Run every schedule that is due. Returns how many were processed."""
    now = now or datetime.now(timezone.utc)
    # bypass_rls: the runner works across tenants by design, and each generated
    # report is still scoped by the token minted for its own creator.
    async with tenant_session(session_factory, bypass_rls=True) as db:
        rows = await due_schedules(db, now=now)
        for row in rows:
            try:
                await run_one(client, settings, db, row, now=now)
            except Exception as exc:  # noqa: BLE001 — one bad schedule must not stop the rest
                log.error("schedule_failed", extra={"schedule": str(row.id), "error": str(exc)})
                row.last_run_at, row.last_status = now, "failed"
                row.last_error = str(exc)[:500]
            finally:
                # Always advance, even after a failure: leaving next_run_at in
                # the past would spin the same broken schedule every tick.
                if row.status == "active":
                    # On from its own time, so 08:00 Mondays stays 08:00 Mondays (BUG-186).
                    row.next_run_at = scheduling.advance(row.frequency, row.next_run_at, now=now)
        return len(rows)


async def loop(
    client: httpx.AsyncClient, settings: AnalyticsSettings,
    session_factory: async_sessionmaker[AsyncSession], stop: asyncio.Event,
) -> None:
    """Tick until asked to stop. Survives its own errors — a scheduler that dies
    on one bad tick is the failure mode this module exists to remove."""
    interval = max(10, settings.reports_scheduler_interval_seconds)
    log.info("reports_scheduler_started", extra={"interval_seconds": interval})
    while not stop.is_set():
        try:
            n = await tick(client, settings, session_factory)
            if n:
                log.info("schedules_run", extra={"count": n})
        except Exception as exc:  # noqa: BLE001
            log.error("scheduler_tick_failed", extra={"error": str(exc)})
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval)
        except asyncio.TimeoutError:
            continue
    log.info("reports_scheduler_stopped")
