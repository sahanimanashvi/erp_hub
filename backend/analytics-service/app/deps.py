"""analytics-service dependencies: auth guards, bearer-token passthrough, and the
RLS-scoped DB session used by the Reports engine.

Aggregation still forwards the raw bearer token to downstream services (so their
RLS + permissions enforce cross-school isolation). The Reports engine additionally
persists templates/jobs/schedules/audit in analytics' own tables, so this module
now also exposes an RLS tenant session (``get_tenant_db``) and the fine-grained
``can_access`` guard.
"""

from __future__ import annotations

from collections.abc import AsyncIterator

from fastapi import Depends, Request
from skolar_common.auth import build_auth
from skolar_common.database import tenant_session
from skolar_common.exceptions import ForbiddenError, UnauthorizedError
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


async def get_tenant_db(
    principal: Principal = Depends(current_principal),
) -> AsyncIterator[AsyncSession]:
    """RLS-scoped session for the report-persistence tables. School reports are
    scoped to the caller's school; a platform Super Admin (no school) bypasses RLS
    so it can read/write platform-scoped report rows."""
    assert _session_factory is not None, "deps.configure() was not called"
    async with tenant_session(
        _session_factory,
        school_id=principal.school_id,
        user_id=principal.user_id,
        bypass_rls=principal.is_superadmin and principal.school_id is None,
    ) as session:
        yield session


async def get_reports_db(
    principal: Principal = Depends(current_principal),
) -> AsyncIterator[AsyncSession]:
    """The Reports engine's session: ``get_tenant_db``, except that a super admin
    is always in platform mode. Their Reports are the platform's whatever school
    the Topbar picker has put on their token (routes/reports.py
    ``_platform_mode``), so their schedules, saved reports and log are the
    platform's rows too, not that school's."""
    assert _session_factory is not None, "deps.configure() was not called"
    async with tenant_session(
        _session_factory,
        school_id=None if principal.is_superadmin else principal.school_id,
        user_id=principal.user_id,
        bypass_rls=principal.is_superadmin,
    ) as session:
        yield session


async def require_school(principal: Principal = Depends(current_principal)) -> Principal:
    if not principal.is_superadmin and principal.school_id is None:
        raise ForbiddenError("Select a school (context switch) before viewing analytics")
    return principal


def bearer_token(request: Request) -> str:
    """The raw access token, to forward to downstream services."""
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:]
    token = request.cookies.get("access_token")
    if token:
        return token
    raise UnauthorizedError("Missing bearer token")
