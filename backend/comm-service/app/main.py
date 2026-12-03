"""comm-service entrypoint.

Module 15: Communication — announcements (broadcast, audience-filtered), direct
messages (1:1 threads with unread tracking), and a personal notification feed.
School-scoped (RLS).
"""

from skolar_common.app_factory import create_app
from skolar_common.database import create_engine, create_session_factory
from skolar_common.health import build_health_router
from skolar_common.redis import create_redis

from app import presence
from app.api import deps
from app.api.routes import (
    announcements,
    message_actions,
    message_reports,
    messages,
    notifications,
    outbound,
    teacher_feedback,
)
from app.settings import get_settings

settings = get_settings()

engine = create_engine(settings.database_url)
session_factory = create_session_factory(engine)
redis_client = create_redis(settings.redis_url)

deps.configure(session_factory=session_factory)
presence.configure(redis_client)


async def _shutdown() -> None:
    await engine.dispose()
    await redis_client.aclose()


app = create_app(settings=settings, version="0.15.0", on_shutdown=_shutdown,
                 redis=redis_client)
app.include_router(
    build_health_router(service_name=settings.service_name, version="0.15.0",
                        engine=engine, redis_client=redis_client)
)
app.include_router(announcements.router)
app.include_router(messages.router)
app.include_router(message_actions.router)
app.include_router(message_reports.router)
app.include_router(notifications.router)
app.include_router(outbound.router)
app.include_router(teacher_feedback.router)


@app.get("/", tags=["meta"])
async def root() -> dict:
    return {"service": settings.service_name, "status": "running", "docs": "/docs"}
