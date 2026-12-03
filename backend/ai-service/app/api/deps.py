"""ai-service dependencies: auth guards, RLS-scoped tenant session, LLM provider.

Same tenant model as erp/lms: AI resources (documents, conversations, reports)
live inside the caller's active school, so the tenant context comes from the
scoped access token. The LLM provider is a process-wide singleton configured at
startup and injected into routes.
"""

from __future__ import annotations

from collections.abc import AsyncIterator

from fastapi import Depends
from skolar_common.auth import build_auth
from skolar_common.database import tenant_session
from skolar_common.exceptions import ForbiddenError
from skolar_common.rbac import Principal
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import ai_context
from app.governor import Governor
from app.llm import LLMProvider
from app.settings import get_settings

_settings = get_settings()

_auth = build_auth(secret=_settings.jwt_secret_key, algorithm=_settings.jwt_algorithm)
current_principal = _auth.current_principal
require = _auth.require
require_roles = _auth.require_roles

_session_factory: async_sessionmaker[AsyncSession] | None = None
_provider: LLMProvider | None = None
_governor: Governor | None = None


def configure(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    provider: LLMProvider,
    governor: Governor | None = None,
) -> None:
    global _session_factory, _provider, _governor
    _session_factory = session_factory
    _provider = provider
    _governor = governor


def get_provider() -> LLMProvider:
    assert _provider is not None, "deps.configure() was not called"
    return _provider


def get_governor() -> Governor:
    """The cache / budget / routing / accounting wrapper every AI call goes through."""
    assert _governor is not None, "deps.configure() was not called with a governor"
    return _governor


async def get_tenant_db(
    principal: Principal = Depends(current_principal),
) -> AsyncIterator[AsyncSession]:
    assert _session_factory is not None, "deps.configure() was not called"
    if not principal.is_superadmin and principal.school_id is None:
        raise ForbiddenError("Select a school (context switch) before using the AI Engine")
    # Set here because nearly every AI route takes a tenant session.
    bind_caller(principal)
    async with tenant_session(
        _session_factory,
        school_id=principal.school_id,
        user_id=principal.user_id,
        bypass_rls=principal.is_superadmin and principal.school_id is None,
    ) as session:
        yield session


def bind_caller(principal: Principal) -> None:
    """Name the caller for every AI call this request makes.

    Behind the central AI gateway these become the headers it meters tokens by,
    per school and per user (see app.ai_context). The binding lives only as long
    as the request's own task.
    """
    ai_context.bind(
        school_id=principal.school_id, user_id=principal.user_id,
        role=principal.role_key or (principal.role.value if principal.role else None),
        email=principal.email,
    )


def active_school_id(principal: Principal) -> str:
    if principal.school_id is None:
        raise ForbiddenError("No active school context")
    return principal.school_id
