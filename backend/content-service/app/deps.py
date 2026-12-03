"""content-service dependencies: the session, and the guards the portals need.

Most of this service is internal (``X-Internal-Token``, app/api.py). The library
routes are the exception — a browser calls them with the signed-in user's own
token, because a student and a teacher are shown different files. So the auth
guards are built here, from the same JWT settings every other service uses.
"""

from __future__ import annotations

from collections.abc import AsyncIterator

from fastapi import HTTPException, status
from skolar_common.auth import build_auth
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.settings import get_settings

_settings = get_settings()

_auth = build_auth(secret=_settings.jwt_secret_key, algorithm=_settings.jwt_algorithm)
current_principal = _auth.current_principal
require = _auth.require
require_roles = _auth.require_roles

_factory: async_sessionmaker[AsyncSession] | None = None


def configure(*, session_factory: async_sessionmaker[AsyncSession] | None) -> None:
    global _factory
    _factory = session_factory


async def get_db() -> AsyncIterator[AsyncSession]:
    """A session on the bank. No CONTENT_DATABASE_URL = no bank, and the route 503s."""
    if _factory is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="The content bank is not configured")
    async with _factory() as session:
        yield session
