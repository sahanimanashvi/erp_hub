"""FastAPI dependencies for auth-service: DB session, Redis, DI wiring, auth guards.

The auth guards only need settings, so they're built at import and can be used
directly as ``Depends(...)``. DB session factory + Redis are runtime singletons
wired in ``main.py`` via ``configure()`` (and overridable in tests).
"""

from __future__ import annotations

from collections.abc import AsyncIterator

from fastapi import Depends
from redis.asyncio import Redis
from skolar_common.auth import build_auth
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.repositories import RefreshTokenRepository, UserRepository
from app.services.auth_service import AuthService
from app.services.oauth_service import OAuthService
from app.services.otp_service import OtpService
from app.services.token_service import TokenService
from app.settings import AuthSettings, get_settings

_settings = get_settings()

# Uniform auth guards (same implementation across all services).
_auth = build_auth(secret=_settings.jwt_secret_key, algorithm=_settings.jwt_algorithm)
current_principal = _auth.current_principal
require = _auth.require
require_roles = _auth.require_roles
require_tenant = _auth.require_tenant

# Runtime infra singletons, set by configure() at startup.
_session_factory: async_sessionmaker[AsyncSession] | None = None
_redis: Redis | None = None


def configure(*, session_factory: async_sessionmaker[AsyncSession], redis: Redis) -> None:
    global _session_factory, _redis
    _session_factory = session_factory
    _redis = redis


async def get_session() -> AsyncIterator[AsyncSession]:
    assert _session_factory is not None, "deps.configure() was not called"
    async with _session_factory() as session, session.begin():
        yield session


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    """The raw factory, for work that must NOT share the request's transaction.

    ``get_session`` wraps the request in ``session.begin()``, so anything written
    through it is rolled back when the route raises. That is right for domain
    writes and wrong for an audit row about the failure itself — recording a
    rejected sign-in only to have the 401 erase it is the same as not recording
    it at all.
    """
    assert _session_factory is not None, "deps.configure() was not called"
    return _session_factory


def get_redis() -> Redis:
    assert _redis is not None, "deps.configure() was not called"
    return _redis


def get_auth_service(
    session: AsyncSession = Depends(get_session),
    redis: Redis = Depends(get_redis),
    settings: AuthSettings = Depends(get_settings),
) -> AuthService:
    user_repo = UserRepository(session)
    refresh_repo = RefreshTokenRepository(session)
    return AuthService(
        users=user_repo,
        tokens=TokenService(settings, refresh_repo, user_repo, redis=redis),
        otp=OtpService(redis),
        oauth=OAuthService(settings),
        require_admin_2fa=settings.admin_require_2fa,
    )
