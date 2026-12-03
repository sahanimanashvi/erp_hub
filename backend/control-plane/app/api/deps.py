"""control-plane dependencies: super-admin guard and a plain (non-RLS) session.

Every control-plane table is platform-wide, so the session bypasses RLS; the
guard is what keeps a school's principal out.
"""

from __future__ import annotations

from collections.abc import AsyncIterator

from skolar_common.auth import build_auth
from skolar_common.database import tenant_session
from skolar_common.rbac import Principal, Role
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import cells
from app.settings import get_settings

_settings = get_settings()
_auth = build_auth(secret=_settings.jwt_secret_key, algorithm=_settings.jwt_algorithm)
superadmin = _auth.require_roles(Role.SUPERADMIN)

_session_factory: async_sessionmaker[AsyncSession] | None = None


def configure(*, session_factory: async_sessionmaker[AsyncSession]) -> None:
    global _session_factory
    _session_factory = session_factory


async def get_db() -> AsyncIterator[AsyncSession]:
    assert _session_factory is not None, "deps.configure() was not called"
    async with tenant_session(_session_factory, bypass_rls=True) as session:
        # This server registers itself as the "primary" cell, so a
        # single-server deployment needs nothing but CELL_SECRET set. One
        # indexed SELECT when it already is — cheaper than a cache that a
        # rolled-back first request could leave claiming it had run.
        await cells.ensure_primary(session)
        yield session


def actor(principal: Principal) -> dict:
    """The super admin, as the school servers' audit trails will record them."""
    return {"id": principal.user_id, "email": principal.email or ""}


__all__ = ["actor", "configure", "get_db", "superadmin"]
