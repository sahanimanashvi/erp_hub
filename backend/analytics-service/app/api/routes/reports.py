"""Reports API — the central report engine.

Flow: catalog (role/scope-aware) → generate (RBAC + scope validated, aggregated
via token-forwarded fan-out) → preview/export/schedule/template, all audited.

Scope rules:
- Platform reports (scope="platform") are the Super Admin's, whether or not a
  school is picked in their Topbar: Reports is always platform-wide for them
  (see ``_platform_mode``).
- School reports (scope="school") require a school context — a Principal (or a
  delegated operator acting as one).
Cross-school isolation is enforced twice: the fan-out forwards the caller's token
(downstream RLS), and the persistence tables are RLS-scoped.
"""

from __future__ import annotations

import asyncio
import json
import time
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import APIRouter, Depends, Request, status
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError
from skolar_common.rbac import Principal
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import bearer_token, can_access, get_reports_db
from app.platform_scope import platform_token
from app.reports import catalog as catalog_mod
from app.reports import engine
# Imported at module load, NOT inside the route. Under the single-port backend
# every service's package is literally named ``app`` and only one such tree stays
# resident, so a function-local ``from app.reports import …`` at request time
# resolves to whichever service that is (ai-service) and raises
# ModuleNotFoundError. Verified the hard way.
from app.reports import runner as _runner
from app.reports import scheduling
from app.repositories import (
    AuditRepository,
    JobRepository,
    ScheduleRepository,
    TemplateRepository,
)
from app.schemas_reports import (
    AuditOut,
    ExportRequest,
    GenerateRequest,
    JobOut,
    MessageOut,
    PrintedRequest,
    ScheduleCreate,
    ScheduleOut,
    ScheduleUpdate,
    TemplateCreate,
    TemplateOut,
    TemplateUpdate,
)
from app.settings import get_settings

router = APIRouter(prefix="/api/reports", tags=["reports"])
_settings = get_settings()
_client = httpx.AsyncClient(timeout=15.0)

_view = can_access("reports.view")
_export = can_access("reports.export")
_configure = can_access("reports.configure")


async def aclose() -> None:
    await _client.aclose()


def _platform_mode(principal: Principal) -> bool:
    """Whether this caller's Reports are the platform's.

    A super admin's are, always. The Topbar picker puts a school on their token
    so Communication and the assistant act inside it, and Reports used to follow
    it: the catalog switched to that school's categories, every platform
    category in the sidebar opened the school's Overview, and a platform report
    refused to run with "no school selected" while the page still said
    platform-scoped. No super admin screen, web or app, offers school reports,
    so the picked school is ignored here, as /api/analytics/platform ignores it.
    """
    return principal.is_superadmin


def _fan_out_token(principal: Principal, token: str, platform_scope: bool) -> str:
    """The token a report's downstream calls go out with. A platform report is
    asked for without the school a super admin may have picked, or payments and
    every other RLS-scoped service would answer for that one school."""
    return platform_token(_settings, principal, token) if platform_scope else token


def _actor(principal: Principal) -> str:
    return principal.role.value if principal.role else (principal.role_key or "user")


def _resolve(principal: Principal, report_key: str):
    """Validate the report exists and the caller's scope permits it. Returns
    (report_def, school_id, platform_scope)."""
    report = catalog_mod.get_report(report_key)
    if report is None:
        raise NotFoundError(f"Unknown report '{report_key}'")
    if report.scope == catalog_mod.PLATFORM:
        if not _platform_mode(principal):
            raise ForbiddenError("Platform reports are for the Super Admin")
        return report, None, True
    # school report
    if principal.school_id is None:
        raise ForbiddenError("Select a school before running school reports")
    return report, principal.school_id, False


def _ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _clean(filters: dict | None) -> dict:
    return {k: v for k, v in (filters or {}).items() if v not in (None, "")}


def _fkey(filters: dict) -> str:
    return json.dumps(filters, sort_keys=True, default=str)


# Duplicates that arrive together. Three quick clicks on Generate are three
# requests in three transactions, and none of them can see the audit row the
# others have not committed yet, so the database check alone let all three
# through (Principal BUG-200). The service runs in one process, so a claim held
# here, checked and set with no await in between, settles it; the database
# check still covers a restart or a second process.
_CLAIMS: dict[tuple, float] = {}


def _claim(key: tuple, window_s: float) -> bool:
    """True the first time ``key`` is seen within ``window_s`` seconds."""
    now = time.monotonic()
    if len(_CLAIMS) > 5000:
        for k, at in list(_CLAIMS.items()):
            if now - at > 3600:
                _CLAIMS.pop(k, None)
    last = _CLAIMS.get(key)
    if last is not None and now - last < window_s:
        return False
    _CLAIMS[key] = now
    return True


# The same report asked for again while it is still being built is answered by
# the run already under way, not by a second one (Principal BUG-200).
_INFLIGHT: dict[tuple, asyncio.Future] = {}


async def _once(key: tuple, make):
    fut = _INFLIGHT.get(key)
    if fut is None:
        fut = asyncio.ensure_future(make())
        _INFLIGHT[key] = fut
        fut.add_done_callback(lambda _f: _INFLIGHT.pop(key, None))
    # One caller giving up does not cancel the run the others are waiting on.
    return await asyncio.shield(fut)


async def _audit_once(
    db: AsyncSession, principal: Principal, request: Request, *, action: str, report, school_id,
    platform_scope: bool, filters: dict, window: timedelta, metadata: dict | None = None,
    match: dict | None = None,
) -> bool:
    """Record ``action`` unless the same person did the same thing to the same
    report, with the same filters (and ``match``), within ``window``. Returns
    whether it was recorded."""
    match = match or {}
    key = (action, str(principal.user_id), report.key, _fkey(filters), _fkey(match))
    if not _claim(key, window.total_seconds()):
        return False
    audit = AuditRepository(db)
    if principal.user_id:
        recent = await audit.recent(actor_user_id=principal.user_id, action=action, report_key=report.key,
                                    since=datetime.now(timezone.utc) - window)
        for r in recent:
            meta = r.metadata_ or {}
            if (meta.get("filters") or {}) == filters and all(meta.get(k) == v for k, v in match.items()):
                return False
    await audit.record(
        actor_user_id=principal.user_id, actor_role=_actor(principal), action=action, report_key=report.key,
        school_id=school_id, platform_scope=platform_scope,
        metadata={"filters": filters, **match, **(metadata or {})}, ip_address=_ip(request),
    )
    return True


# ---------------------------------------------------------------------------
# Catalog
# ---------------------------------------------------------------------------
@router.get("/catalog")
async def get_catalog(principal: Principal = Depends(_view)) -> dict:
    return catalog_mod.catalog_for(
        is_superadmin=principal.is_superadmin,
        has_school=principal.school_id is not None and not _platform_mode(principal),
    )


# ---------------------------------------------------------------------------
# Generate (preview)
# ---------------------------------------------------------------------------
@router.post("/generate")
async def generate_report(
    body: GenerateRequest,
    request: Request,
    principal: Principal = Depends(_view),
    token: str = Depends(bearer_token),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> dict:
    report, school_id, platform_scope = _resolve(principal, body.reportKey)
    filters = _clean(body.filters)
    # Identical requests while one is running share it (BUG-200).
    result = await _once(
        ("generate", str(principal.user_id), str(school_id), report.key, _fkey(filters), hash(token)),
        lambda: engine.generate(
            _client, _settings, report=report, token=_fan_out_token(principal, token, platform_scope),
            school_id=school_id, filters=body.filters, generated_by=_actor(principal),
        ),
    )
    # Opening a page shows its report without an entry (``auto``): only a
    # Generate is recorded, and the same person generating the same report with
    # the same filters within ten minutes is one entry (Principal BUG-179,
    # BUG-196, BUG-200).
    if not body.auto:
        await _audit_once(db, principal, request, action="report.generated", report=report, school_id=school_id,
                          platform_scope=platform_scope, filters=filters, window=GENERATE_AUDIT_WINDOW)
    return result


GENERATE_AUDIT_WINDOW = timedelta(minutes=10)
# A second print or download of the same thing straight after the first is
# the same act (a double click, a print dialog cancelled and reopened).
PRINT_AUDIT_WINDOW = timedelta(minutes=2)
EXPORT_AUDIT_WINDOW = timedelta(seconds=60)


@router.post("/printed", response_model=MessageOut)
async def report_printed(
    body: PrintedRequest,
    request: Request,
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> MessageOut:
    """Record a print, as exports are recorded (BUG-180), once per print
    (BUG-179)."""
    report, school_id, platform_scope = _resolve(principal, body.reportKey)
    await _audit_once(db, principal, request, action="report.printed", report=report, school_id=school_id,
                      platform_scope=platform_scope, filters=_clean(body.filters), window=PRINT_AUDIT_WINDOW)
    return MessageOut(message="Recorded")


# ---------------------------------------------------------------------------
# Export → creates a job + audit, returns generated file content (CSV)
# ---------------------------------------------------------------------------
@router.post("/export", response_model=JobOut, status_code=status.HTTP_201_CREATED)
async def export_report(
    body: ExportRequest,
    request: Request,
    principal: Principal = Depends(_export),
    token: str = Depends(bearer_token),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> JobOut:
    report, school_id, platform_scope = _resolve(principal, body.reportKey)
    result = await engine.generate(
        _client, _settings, report=report, token=_fan_out_token(principal, token, platform_scope),
        school_id=school_id, filters=body.filters, generated_by=_actor(principal),
    )
    csv_text = engine.to_csv(result)
    ext = "csv" if body.format in ("csv", "excel") else "csv"
    fname = f"{report.key.replace('.', '_')}-{datetime.now(timezone.utc):%Y%m%d}.{ext}"
    job = await JobRepository(db).create(
        report_key=report.key, requested_by=principal.user_id, school_id=school_id,
        platform_scope=platform_scope, status="ready", filters_json=body.filters,
        export_format=body.format, file_name=fname, file_content=csv_text,
        completed_at=datetime.now(timezone.utc),
    )
    # One entry per download, not one per click of a double click (BUG-179).
    await _audit_once(db, principal, request, action="report.exported", report=report, school_id=school_id,
                      platform_scope=platform_scope, filters=_clean(body.filters), window=EXPORT_AUDIT_WINDOW,
                      match={"format": body.format}, metadata={"job": str(job.id)})
    return JobOut.model_validate(_job_dict(job))


@router.get("/jobs/{job_id}", response_model=JobOut)
async def get_job(
    job_id: str,
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> JobOut:
    job = await JobRepository(db).get(job_id)
    if job is None:
        raise NotFoundError("Report job not found")
    return JobOut.model_validate(_job_dict(job))


# ---------------------------------------------------------------------------
# Templates
# ---------------------------------------------------------------------------
@router.get("/templates", response_model=list[TemplateOut])
async def list_templates(
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> list[TemplateOut]:
    rows = await TemplateRepository(db).list(platform_only=_platform_mode(principal))
    return [TemplateOut.model_validate(_tpl_dict(r)) for r in rows]


@router.post("/templates", response_model=TemplateOut, status_code=status.HTTP_201_CREATED)
async def create_template(
    body: TemplateCreate,
    request: Request,
    principal: Principal = Depends(_configure),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> TemplateOut:
    report, school_id, platform_scope = _resolve(principal, body.report_key)
    # The same report saved twice under one name is one saved report (BUG-183).
    for t in await TemplateRepository(db).list():
        if (t.report_key == body.report_key and str(t.owner_user_id) == str(principal.user_id)
                and t.name.strip().lower() == body.name.strip().lower()):
            raise ConflictError(f"You already have a saved report called “{t.name}”.")
    row = await TemplateRepository(db).create(
        name=body.name, report_key=body.report_key, owner_user_id=principal.user_id,
        school_id=school_id, platform_scope=platform_scope, filters_json=body.filters,
        columns_json=body.columns, visibility=body.visibility,
    )
    await AuditRepository(db).record(
        actor_user_id=principal.user_id, actor_role=_actor(principal),
        action="report.template_created", report_key=body.report_key, school_id=school_id,
        platform_scope=platform_scope, metadata={"name": body.name}, ip_address=_ip(request),
    )
    return TemplateOut.model_validate(_tpl_dict(row))


@router.put("/templates/{template_id}", response_model=TemplateOut)
async def update_template(
    template_id: str,
    body: TemplateUpdate,
    request: Request,
    principal: Principal = Depends(_configure),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> TemplateOut:
    """Rename a saved report or give it new filters (Principal BUG-238: there
    was Apply and Delete, and no Edit)."""
    repo = TemplateRepository(db)
    row = await repo.get(template_id)
    if row is None:
        raise NotFoundError("Saved report not found")
    if body.name is not None and body.name.strip().lower() != row.name.strip().lower():
        for t in await repo.list():
            if (t.id != row.id and t.report_key == row.report_key and str(t.owner_user_id) == str(row.owner_user_id)
                    and t.name.strip().lower() == body.name.strip().lower()):
                raise ConflictError(f"You already have a saved report called “{t.name}”.")
        row.name = body.name
    if body.filters is not None:
        row.filters_json = _clean(body.filters)
    await db.flush()
    await AuditRepository(db).record(
        actor_user_id=principal.user_id, actor_role=_actor(principal),
        action="report.template_updated", report_key=row.report_key,
        school_id=str(row.school_id) if row.school_id else None,
        platform_scope=row.platform_scope, metadata={"name": row.name}, ip_address=_ip(request),
    )
    return TemplateOut.model_validate(_tpl_dict(row))


@router.delete("/templates/{template_id}", response_model=MessageOut)
async def delete_template(
    template_id: str,
    request: Request,
    principal: Principal = Depends(_configure),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> MessageOut:
    """Remove a saved template.

    Saving one used to be a one-way door: the record was written, never listed
    anywhere in the UI, and there was no route to remove it — so a template
    created by mistake was permanent. Deleting is recorded like every other
    report action.
    """
    repo = TemplateRepository(db)
    row = await repo.get(template_id)
    if row is None:
        raise NotFoundError("Template not found")
    key = row.report_key
    school_id = str(row.school_id) if row.school_id else None
    platform_scope = row.platform_scope
    await repo.delete(row)
    await AuditRepository(db).record(
        actor_user_id=principal.user_id, actor_role=_actor(principal),
        action="report.template_deleted", report_key=key, school_id=school_id,
        platform_scope=platform_scope, ip_address=_ip(request),
    )
    return MessageOut(message="Template deleted")


# ---------------------------------------------------------------------------
# Scheduled reports
# ---------------------------------------------------------------------------
@router.get("/schedules", response_model=list[ScheduleOut])
async def list_schedules(
    category: str | None = None,
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> list[ScheduleOut]:
    """Every schedule, or one category's (``category``, by the catalog: the
    Staff page lists its own schedules, not Academic's; Principal BUG-234)."""
    rows = await ScheduleRepository(db).list(platform_only=_platform_mode(principal))
    if category:
        rows = [r for r in rows if catalog_mod.in_category(r.report_key, category)]
    return [ScheduleOut.model_validate(_sched_dict(r)) for r in rows]


@router.post("/schedule", response_model=ScheduleOut, status_code=status.HTTP_201_CREATED)
async def create_schedule(
    body: ScheduleCreate,
    request: Request,
    principal: Principal = Depends(_configure),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> ScheduleOut:
    report, school_id, platform_scope = _resolve(principal, body.report_key)
    await _refuse_duplicate_schedule(db, body.report_key, body.name, body.frequency, body.filters)
    row = await ScheduleRepository(db).create(
        report_key=body.report_key, name=body.name, created_by=principal.user_id,
        school_id=school_id, platform_scope=platform_scope, filters_json=body.filters,
        frequency=body.frequency, recipients_json=body.recipients, export_format=body.export_format,
        # The day and time the school chose (BUG-186); each run keeps them.
        next_run_at=scheduling.first_run(body.frequency, at_time=body.at_time, weekday=body.weekday, month_day=body.month_day),
        status="active",
        # The runner regenerates this report later as the person scheduling it
        # now — without their role it could not scope the run at all.
        created_by_role=_actor(principal),
    )
    await AuditRepository(db).record(
        actor_user_id=principal.user_id, actor_role=_actor(principal),
        action="report.scheduled", report_key=body.report_key, school_id=school_id,
        platform_scope=platform_scope, metadata={"frequency": body.frequency}, ip_address=_ip(request),
    )
    return ScheduleOut.model_validate(_sched_dict(row))


@router.put("/schedules/{schedule_id}", response_model=ScheduleOut)
async def update_schedule(
    schedule_id: str,
    body: ScheduleUpdate,
    request: Request,
    principal: Principal = Depends(_configure),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> ScheduleOut:
    repo = ScheduleRepository(db)
    row = await repo.get(schedule_id)
    if row is None:
        raise NotFoundError("Schedule not found")
    if body.name is not None or body.frequency is not None or body.filters is not None:
        await _refuse_duplicate_schedule(
            db, row.report_key, body.name if body.name is not None else row.name,
            body.frequency or row.frequency, body.filters if body.filters is not None else row.filters_json,
            exclude_id=row.id,
        )
    if body.name is not None:
        row.name = body.name
    if body.filters is not None:
        row.filters_json = body.filters
    if body.frequency is not None:
        row.frequency = body.frequency
    if body.recipients is not None:
        row.recipients_json = body.recipients
    if body.export_format is not None:
        row.export_format = body.export_format
    # A new frequency, day or time sets the next run afresh (BUG-193).
    if any(v is not None for v in (body.frequency, body.at_time, body.weekday, body.month_day)):
        cur = (row.next_run_at or datetime.now(timezone.utc)).astimezone(scheduling.SCHOOL_TZ)
        row.next_run_at = scheduling.first_run(
            row.frequency, at_time=body.at_time or f"{cur.hour:02d}:{cur.minute:02d}",
            weekday=body.weekday if body.weekday is not None else cur.weekday(),
            month_day=body.month_day if body.month_day is not None else min(cur.day, 28),
        )
    if body.status is not None:
        # Pause stops it; resuming picks up at the next of its own times (BUG-203).
        if body.status == "active" and row.status != "active" and row.next_run_at is not None:
            row.next_run_at = scheduling.advance(row.frequency, row.next_run_at, now=datetime.now(timezone.utc))
        row.status = body.status
    await db.flush()
    await AuditRepository(db).record(
        actor_user_id=principal.user_id, actor_role=_actor(principal),
        action="report.schedule_updated", report_key=row.report_key,
        school_id=str(row.school_id) if row.school_id else None,
        platform_scope=row.platform_scope, ip_address=_ip(request),
    )
    return ScheduleOut.model_validate(_sched_dict(row))


@router.post("/schedules/{schedule_id}/run", response_model=ScheduleOut)
async def run_schedule_now(
    schedule_id: str,
    request: Request,
    principal: Principal = Depends(_configure),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> ScheduleOut:
    """Generate and deliver this schedule immediately.

    A schedule created today with a NEXT RUN next week cannot be verified: the
    operator has no way to see whether recipients, formatting and delivery
    actually work until the window arrives, by which point a mistake has already
    failed silently. This runs the same code path the background runner uses, so
    a successful test is evidence about the real thing — and it records its
    outcome on the row (LAST RUN / status / error) exactly as a scheduled run
    would.
    """
    repo = ScheduleRepository(db)
    row = await repo.get(schedule_id)
    if row is None:
        raise NotFoundError("Schedule not found")
    now = datetime.now(timezone.utc)
    async with httpx.AsyncClient(timeout=60.0) as client:
        try:
            await _runner.run_one(client, _settings, db, row, now=now)
        except Exception as exc:  # noqa: BLE001 — report the failure on the row
            row.last_run_at, row.last_status = now, "failed"
            row.last_error = str(exc)[:500]
    await db.flush()
    await AuditRepository(db).record(
        actor_user_id=principal.user_id, actor_role=_actor(principal),
        action="report.schedule_run_now", report_key=row.report_key,
        school_id=str(row.school_id) if row.school_id else None,
        platform_scope=row.platform_scope, ip_address=_ip(request),
    )
    return ScheduleOut.model_validate(_sched_dict(row))


@router.delete("/schedules/{schedule_id}", response_model=MessageOut)
async def delete_schedule(
    schedule_id: str,
    request: Request,
    principal: Principal = Depends(_configure),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> MessageOut:
    repo = ScheduleRepository(db)
    row = await repo.get(schedule_id)
    if row is None:
        raise NotFoundError("Schedule not found")
    key, sid, plat = row.report_key, str(row.school_id) if row.school_id else None, row.platform_scope
    await repo.delete(row)
    await AuditRepository(db).record(
        actor_user_id=principal.user_id, actor_role=_actor(principal),
        action="report.schedule_deleted", report_key=key, school_id=sid,
        platform_scope=plat, ip_address=_ip(request),
    )
    return MessageOut(message="Schedule deleted")


# ---------------------------------------------------------------------------
# Audit
# ---------------------------------------------------------------------------
@router.get("/audit", response_model=list[AuditOut])
async def list_audit(
    limit: int = 25,
    offset: int = 0,
    category: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    report_key: str | None = None,
    action: str | None = None,
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_reports_db, scope="function"),
) -> list[AuditOut]:
    """A page of the log (BUG-205): ``limit``/``offset``, one category's
    reports (BUG-184) and a date range (YYYY-MM-DD, the school's days)."""
    platform_only = _platform_mode(principal)

    def day(s: str | None, plus: int = 0):
        if not s:
            return None
        try:
            d = datetime.strptime(s[:10], "%Y-%m-%d").replace(tzinfo=scheduling.SCHOOL_TZ)
        except ValueError:
            return None
        return (d + timedelta(days=plus)).astimezone(timezone.utc)

    # A category's reports by the catalog, not by its key as a prefix: the
    # Staff / HR page's reports are "staff.*" and Communication's "comm.*"
    # (Principal BUG-234).
    keys = catalog_mod.report_keys_in(category) if category else None
    rows = await AuditRepository(db).list(
        platform_only=platform_only, limit=min(max(limit, 1), 200), offset=max(offset, 0),
        key_prefix=f"{category}." if category and keys is None else None, since=day(date_from), until=day(date_to, 1),
        report_key=report_key or None, action=action or None, report_keys=keys,
    )
    return [AuditOut.model_validate(_audit_dict(r)) for r in rows]


async def _refuse_duplicate_schedule(db, report_key: str, name: str, frequency: str, filters: dict, *, exclude_id=None) -> None:
    """One schedule per report, name, frequency and filters (BUG-191, BUG-212)."""
    want = {k: v for k, v in (filters or {}).items() if v not in (None, "")}
    for s in await ScheduleRepository(db).list():
        if exclude_id is not None and s.id == exclude_id:
            continue
        have = {k: v for k, v in (s.filters_json or {}).items() if v not in (None, "")}
        if (s.report_key == report_key and s.frequency == frequency and have == want
                and s.name.strip().lower() == (name or "").strip().lower()):
            raise ConflictError(f"“{s.name}” is already scheduled {s.frequency}. Edit that schedule instead.")


# ---------------------------------------------------------------------------
# serializers
# ---------------------------------------------------------------------------
def _job_dict(j) -> dict:
    return {
        "id": str(j.id), "report_key": j.report_key, "status": j.status,
        "export_format": j.export_format, "file_name": j.file_name,
        "file_content": j.file_content, "error_message": j.error_message,
        "created_at": j.created_at, "completed_at": j.completed_at,
    }


def _tpl_dict(r) -> dict:
    return {
        "id": str(r.id), "name": r.name, "report_key": r.report_key,
        "filters": r.filters_json, "columns": r.columns_json, "visibility": r.visibility,
        "created_at": r.created_at,
    }


def _sched_dict(r) -> dict:
    return {
        "id": str(r.id), "report_key": r.report_key, "name": r.name,
        "filters": r.filters_json, "frequency": r.frequency, "recipients": r.recipients_json,
        "export_format": r.export_format, "next_run_at": r.next_run_at, "status": r.status,
        "created_at": r.created_at,
        # Without these a schedule failing every run looks exactly like one that
        # works — the only thing on screen would be a next_run_at that slides.
        "last_run_at": r.last_run_at, "last_status": r.last_status, "last_error": r.last_error,
    }


def _audit_dict(r) -> dict:
    return {
        "id": str(r.id), "actor_user_id": str(r.actor_user_id) if r.actor_user_id else None,
        "actor_role": r.actor_role, "action": r.action, "report_key": r.report_key,
        "school_id": str(r.school_id) if r.school_id else None, "platform_scope": r.platform_scope,
        "metadata": r.metadata_, "created_at": r.created_at,
    }
