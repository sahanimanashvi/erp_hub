"""control-plane entrypoint.

The central server's own service: the registry of school servers, the school
directory with plans and subscriptions, AI model management, the AI gateway
every school server's AI calls pass through, AI usage per school and per user,
and login routing for the central sign-in page.

It runs on the central VM (today, the only VM, which is also the first school
server). A school-only server sets CP_ENABLED=false and backend/server.py does
not load it.
"""

from skolar_common.app_factory import create_app
from skolar_common.database import create_engine, create_session_factory
from skolar_common.health import build_health_router
from skolar_common.redis import create_redis

from app.api import deps
from app.api.routes import admin, ai, gateway, route_login
from app.settings import get_settings

settings = get_settings()

engine = create_engine(settings.database_url)
session_factory = create_session_factory(engine)
redis_client = create_redis(settings.redis_url)

deps.configure(session_factory=session_factory)


async def _shutdown() -> None:
    await engine.dispose()
    await redis_client.aclose()


app = create_app(settings=settings, version="1.0.0", on_shutdown=_shutdown, redis=redis_client)
app.include_router(
    build_health_router(
        service_name=settings.service_name,
        version="1.0.0",
        engine=engine,
        redis_client=redis_client,
    )
)
app.include_router(admin.router)
app.include_router(ai.router)
app.include_router(gateway.router)
app.include_router(route_login.router)


@app.get("/", tags=["meta"])
async def root() -> dict:
    return {"service": settings.service_name, "status": "running", "docs": "/docs"}
