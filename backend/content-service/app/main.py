"""content-service entrypoint.

The LMS content bank (LMS-Content/ARCHITECTURE.md): notes, lessons, questions
and answered doubts per board / class / subject / chapter. The tutor reads it
before calling a model and writes the model's answers back.
"""

from skolar_common.app_factory import create_app
from skolar_common.database import create_engine, create_session_factory
from sqlalchemy import event

from app import api, library_api
from app.settings import get_settings

settings = get_settings()

# Its own database; none configured = the routes answer 503 and callers fall back to the model.
engine = create_engine(settings.content_database_url) if settings.content_database_url else None
session_factory = create_session_factory(engine) if engine is not None else None


def _search_path(dbapi_conn, _record) -> None:
    # Every table is in schema "content" (LMS-Content/schema/content.sql). Sent on
    # the raw asyncpg connection: through the adapter it would run inside a
    # transaction, and the pool's reset rollback would undo it.
    dbapi_conn.run_async(lambda conn: conn.execute("SET search_path = content, public"))


if engine is not None:
    event.listen(engine.sync_engine, "connect", _search_path)

api.configure(session_factory=session_factory)


async def _shutdown() -> None:
    if engine is not None:
        await engine.dispose()


app = create_app(settings=settings, version="0.1.0", on_shutdown=_shutdown)
app.include_router(api.router)
# The portals' half of the bank: the syllabus index and the notes.
app.include_router(library_api.router)


@app.get("/", tags=["meta"])
async def root() -> dict:
    return {"service": settings.service_name, "status": "running", "configured": engine is not None}
