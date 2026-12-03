"""payment-service dependencies: auth guards + RLS-scoped tenant session.

Payments are school-scoped (fee items, invoices, and transactions belong
to one school), so the tenant context comes from the scoped access token.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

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
        raise ForbiddenError("Select a school (context switch) before using billing")
    async with tenant_session(
        _session_factory,
        school_id=principal.school_id,
        user_id=principal.user_id,
        bypass_rls=principal.is_superadmin and principal.school_id is None,
    ) as session:
        yield session


def active_school_id(principal: Principal) -> str:
    if principal.school_id is None:
        raise ForbiddenError("No active school context")
    return principal.school_id


@asynccontextmanager
async def system_session() -> AsyncIterator[AsyncSession]:
    """RLS-bypassing session for server-to-server work that has no principal —
    e.g. a gateway webhook, which must find an invoice across tenants and record
    a payment without a scoped token."""
    assert _session_factory is not None, "deps.configure() was not called"
    async with tenant_session(
        _session_factory, school_id=None, user_id=None, bypass_rls=True
    ) as session:
        yield session
