"""comm-service dependencies: auth guards + RLS-scoped tenant session.

Communication is school-scoped (announcements, threads, and notifications belong
to one school), so the tenant context comes from the scoped access token.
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

_session_factory: async_sessionmaker[AsyncSession] | None = None


def configure(*, session_factory: async_sessionmaker[AsyncSession]) -> None:
    global _session_factory
    _session_factory = session_factory


async def get_tenant_db(
    principal: Principal = Depends(current_principal),
) -> AsyncIterator[AsyncSession]:
    assert _session_factory is not None, "deps.configure() was not called"
    if not principal.is_superadmin and principal.school_id is None:
        raise ForbiddenError("Select a school (context switch) before using communication")
    async with tenant_session(
        _session_factory,
        school_id=principal.school_id,
        user_id=principal.user_id,
        bypass_rls=principal.is_superadmin and principal.school_id is None,
    ) as session:
        yield session


async def get_db() -> AsyncIterator[AsyncSession]:
    """A plain session with no tenant context.

    For the platform-level tables (marketing_leads, site_events) that carry no
    school_id and no RLS policy — the public demo form and the site tracker
    write them with no principal at all, and the super-admin reads them with a
    no-school token. tenant_session() would refuse both callers.
    """
    assert _session_factory is not None, "deps.configure() was not called"
    async with _session_factory() as session:
        yield session


def active_school_id(principal: Principal) -> str:
    if principal.school_id is None:
        raise ForbiddenError("No active school context")
    return principal.school_id
