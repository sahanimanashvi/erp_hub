"""erp-service dependencies: auth guards + the RLS-scoped tenant DB session.

ERP resources always live inside the caller's ACTIVE school, so the tenant
context comes from the scoped access token (``principal.school_id``). A caller
without a school context (identity-only token) is rejected — they must
context-switch first. Superadmin operates cross-tenant via bypass.
"""

from __future__ import annotations

from collections.abc import AsyncIterator

from fastapi import Depends
from skolar_common.auth import build_auth
from skolar_common.database import tenant_session
from skolar_common.exceptions import ForbiddenError
from skolar_common.rbac import Principal
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.settings import get_settings

_settings = get_settings()

_auth = build_auth(secret=_settings.jwt_secret_key, algorithm=_settings.jwt_algorithm)
current_principal = _auth.current_principal
require = _auth.require
require_roles = _auth.require_roles
can_access = _auth.can_access

_session_factory: async_sessionmaker[AsyncSession] | None = None


def configure(*, session_factory: async_sessionmaker[AsyncSession]) -> None:
    global _session_factory
    _session_factory = session_factory


def session_factory() -> async_sessionmaker[AsyncSession]:
    """The configured factory, for background work that outlives a request.

    A task scheduled with BackgroundTasks runs after the response — and after
    the request's session has been closed — so it must open its own.
    """
    assert _session_factory is not None, "deps.configure() was not called"
    return _session_factory


async def get_tenant_db(
    principal: Principal = Depends(current_principal),
) -> AsyncIterator[AsyncSession]:
    assert _session_factory is not None, "deps.configure() was not called"
    if not principal.is_superadmin and principal.school_id is None:
        raise ForbiddenError("Select a school (context switch) before using ERP")
    async with tenant_session(
        _session_factory,
        school_id=principal.school_id,
        user_id=principal.user_id,
        bypass_rls=principal.is_superadmin and principal.school_id is None,
    ) as session:
        yield session


async def get_public_db() -> AsyncIterator[AsyncSession]:
    """Unauthenticated, RLS-bypassing session for the few *public* writes (e.g. a
    prospective parent submitting an admission enquiry from the public form). The
    route itself must resolve + validate the target school before writing anything.
    """
    assert _session_factory is not None, "deps.configure() was not called"
    async with tenant_session(
        _session_factory, school_id=None, user_id=None, bypass_rls=True
    ) as session:
        yield session


def active_school_id(principal: Principal) -> str:
    """The school new rows are written into (RLS WITH CHECK requires it)."""
    if principal.school_id is None:
        raise ForbiddenError("No active school context")
    return principal.school_id
