"""tenancy-service entrypoint.

Module 3: schools + memberships + context switch, all enforced by Row-Level
Security via the tenant DB dependency.
"""

from skolar_common.app_factory import create_app
from skolar_common.database import create_engine, create_session_factory
from skolar_common.health import build_health_router
from skolar_common.redis import create_redis

from app.api import deps
from app.api.routes import cell, context, memberships, platform, schools
from app.settings import get_settings

settings = get_settings()

engine = create_engine(settings.database_url)
session_factory = create_session_factory(engine)
redis_client = create_redis(settings.redis_url)

deps.configure(session_factory=session_factory)


async def _shutdown() -> None:
    await engine.dispose()
    await redis_client.aclose()


app = create_app(settings=settings, version="0.4.0", on_shutdown=_shutdown,
                 redis=redis_client)
app.include_router(
    build_health_router(service_name=settings.service_name, version="0.3.0",
                        engine=engine, redis_client=redis_client)
)
app.include_router(schools.router)
app.include_router(memberships.router)
app.include_router(context.router)
app.include_router(platform.router)
app.include_router(cell.router)


@app.get("/", tags=["meta"])
async def root() -> dict:
    return {"service": settings.service_name, "status": "running", "docs": "/docs"}
