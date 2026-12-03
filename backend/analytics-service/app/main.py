"""analytics-service entrypoint.

Module 17: Analytics — cross-domain school insights (enrollment, academic
performance, finance) aggregated over the other services' HTTP APIs with the
caller's token. Owns no database; RLS + permissions are enforced downstream.
"""

import asyncio

import httpx
from skolar_common.app_factory import create_app
from skolar_common.database import create_engine, create_session_factory
from skolar_common.logging import get_logger
from skolar_common.redis import create_redis

from app.api.routes import analytics, reports
from app.deps import configure as configure_deps
from app.reports import runner
from app.settings import get_settings

settings = get_settings()
redis_client = create_redis(settings.redis_url)

# The Reports engine persists templates/jobs/schedules/audit in analytics' own
# RLS-scoped tables (aggregation itself stays token-forwarded HTTP fan-out).
engine = create_engine(settings.database_url)
session_factory = create_session_factory(engine)
configure_deps(session_factory=session_factory)


# ---------------------------------------------------------------------------
# Scheduled reports
# ---------------------------------------------------------------------------
# `scheduled_reports` rows and their `next_run_at` were written from the day the
# module shipped, and nothing ever read them — saving a schedule produced a row
# and a reassuring toast, and no report was ever generated or sent. This is the
# half that was missing. It runs in-process: one interval task per service
# instance, which is right for a single-instance deployment. Running several
# replicas would want a lock on the claim query so two of them cannot send the
# same report twice; see runner.due_schedules.
_log = get_logger("analytics")
_scheduler_stop = asyncio.Event()
_scheduler_task: asyncio.Task | None = None
_scheduler_client: httpx.AsyncClient | None = None


async def _startup() -> None:
    global _scheduler_task, _scheduler_client
    if not settings.reports_scheduler_enabled:
        _log.info("reports_scheduler_disabled")
        return
    _scheduler_client = httpx.AsyncClient(timeout=30.0)
    _scheduler_task = asyncio.create_task(
        runner.loop(_scheduler_client, settings, session_factory, _scheduler_stop)
    )


async def _shutdown() -> None:
    _scheduler_stop.set()
    if _scheduler_task is not None:
        try:
            await asyncio.wait_for(_scheduler_task, timeout=10)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            _scheduler_task.cancel()
    if _scheduler_client is not None:
        await _scheduler_client.aclose()
    await analytics.aclose()
    await reports.aclose()
    await engine.dispose()
    await redis_client.aclose()


app = create_app(settings=settings, version="0.17.0", on_startup=_startup,
                 on_shutdown=_shutdown, redis=redis_client)
app.include_router(analytics.router)
app.include_router(reports.router)


@app.get("/health", tags=["health"])
async def health() -> dict:
    return {"status": "ok", "service": settings.service_name, "version": "0.17.0"}


@app.get("/", tags=["meta"])
async def root() -> dict:
    return {"service": settings.service_name, "status": "running", "docs": "/docs"}
