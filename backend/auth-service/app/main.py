"""auth-service entrypoint.

Module 2: full authentication — register, login, refresh (rotation + reuse
detection), logout, me, change-password, OTP, and Google/Microsoft OAuth.
"""

from skolar_common.app_factory import create_app
from skolar_common.database import create_engine, create_session_factory
from skolar_common.health import build_health_router
from skolar_common.redis import create_redis

from app.api import deps
from app.api.routes import auth, demo, internal, oauth, otp
from app.settings import get_settings

settings = get_settings()

engine = create_engine(settings.database_url)
session_factory = create_session_factory(engine)
redis_client = create_redis(settings.redis_url)

# Wire runtime infra into the dependency layer (composition root).
deps.configure(session_factory=session_factory, redis=redis_client)


async def _shutdown() -> None:
    await engine.dispose()
    await redis_client.aclose()


app = create_app(settings=settings, version="0.4.0", on_shutdown=_shutdown,
                 redis=redis_client)
app.include_router(
    build_health_router(service_name=settings.service_name, version="0.2.0",
                        engine=engine, redis_client=redis_client)
)
app.include_router(auth.router)
app.include_router(otp.router)
app.include_router(oauth.router)
app.include_router(demo.router)
app.include_router(internal.router)


@app.get("/", tags=["meta"])
async def root() -> dict:
    # None in production unless ENABLE_API_DOCS=1 (skolar_common.app_factory).
    return {"service": settings.service_name, "status": "running", "docs": app.docs_url}
