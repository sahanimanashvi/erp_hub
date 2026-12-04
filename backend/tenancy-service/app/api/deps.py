"""Dependencies for tenancy-service: auth guards + the RLS-scoped tenant DB session.

``get_tenant_db`` is the heart of tenant isolation: it opens a transaction with
``app.current_school_id`` / ``app.current_user_id`` / ``app.bypass_rls`` set from
the authenticated Principal and the request's path, so every query the route runs
is automatically constrained by Row-Level Security.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, Request
from skolar_common.auth import build_auth
from skolar_common.database import tenant_session
from skolar_common.rbac import Principal
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.settings import get_settings

_settings = get_settings()

_auth = build_auth(secret=_settings.jwt_secret_key, algorithm=_settings.jwt_algorithm)
current_principal = _auth.current_principal
require = _auth.require
require_roles = _auth.require_roles
require_tenant = _auth.require_tenant

_session_factory: async_sessionmaker[AsyncSession] | None = None


def configure(*, session_factory: async_sessionmaker[AsyncSession]) -> None:
    global _session_factory
    _session_factory = session_factory


async def get_tenant_db(
    request: Request,
    principal: Principal = Depends(current_principal),
) -> AsyncIterator[AsyncSession]:
    assert _session_factory is not None, "deps.configure() was not called"
    # School context: prefer an explicit school in the path, else the token's scope.
    path_school = request.path_params.get("school_id")
    school_id = path_school or principal.school_id
    async with tenant_session(
        _session_factory,
        school_id=school_id,
        user_id=principal.user_id,
        bypass_rls=principal.is_superadmin,
    ) as session:
        yield session


async def get_public_db() -> AsyncIterator[AsyncSession]:
    """Unauthenticated, RLS-bypassing session for the handful of *public* reads
    (e.g. resolving a school by its subdomain slug on the login screen, before any
    user has authenticated). Never expose anything beyond public school metadata.
    """
    assert _session_factory is not None, "deps.configure() was not called"
    async with tenant_session(
        _session_factory, school_id=None, user_id=None, bypass_rls=True
    ) as session:
        yield session


@asynccontextmanager
async def platform_session() -> AsyncIterator[AsyncSession]:
    """A session that sees every school's rows, for one cross-school question a
    school's own session cannot answer: whether a login is also used at another
    school (context.py, "Log in as"). Keep every statement in it explicitly
    scoped, and never hand it to a route's general work."""
    assert _session_factory is not None, "deps.configure() was not called"
    async with tenant_session(_session_factory, bypass_rls=True) as session:
        yield session


@asynccontextmanager
async def school_session(school_id: str, user_id: str | None) -> AsyncIterator[AsyncSession]:
    """An RLS session inside one school, for a read the caller's own token cannot
    make yet: at a context switch the identity token has no school, so its
    session sees none of the school's rows. Only open it for a school the caller
    has just been confirmed a member of."""
    assert _session_factory is not None, "deps.configure() was not called"
    async with tenant_session(_session_factory, school_id=school_id, user_id=user_id) as session:
        yield session
