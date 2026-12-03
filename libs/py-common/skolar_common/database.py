"""Async SQLAlchemy engine/session + the RLS tenant-context helper.

The critical function here is ``tenant_session``: it opens a transaction and sets
``app.current_school_id`` via ``SET LOCAL`` so every query inside is auto-scoped
by Row-Level Security. This is the mechanism that guarantees cross-school
isolation without trusting application ``WHERE`` clauses.
"""

from __future__ import annotations

import os
import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncAttrs,
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase


class Base(AsyncAttrs, DeclarativeBase):
    """Declarative base shared by all service models.

    ``AsyncAttrs`` lets us ``await instance.awaitable_attrs.<relationship>`` to
    lazy-load relationships safely in async code.
    """


def _connect_args() -> dict:
    """asyncpg connect options that bound a dial over an unreliable link.

    Without an explicit ``timeout`` asyncpg inherits the OS SYN-retry schedule,
    so a single dropped packet blocks the caller for 40-75s. Bounding it turns
    that into a prompt error the caller can retry. The keepalives stop an idle
    pooled connection being silently reaped by NAT between requests.
    """
    return {
        "timeout": float(os.getenv("DB_CONNECT_TIMEOUT", "8")),
        "server_settings": {"application_name": os.getenv("SERVICE_NAME", "skolar")},
    }


# One engine per (url, echo) for the life of the process.
#
# The backend mounts ~9 services in a SINGLE process, and each asked for its own
# engine. That fragmented the connection budget: erp-service — which serves most
# of a dashboard's calls — was capped at its own small pool while eight other
# pools sat idle, so six concurrent requests queued behind five connections.
#
# Sharing means every service draws from the same pool, so one screen's burst can
# use the whole budget. It also LOWERS the process's ceiling: one pool of
# 8+8 replaces nine pools of 2+3.
#
# Services call engine.dispose() in their shutdown hooks. On a shared engine the
# first one to run closes the pool for everyone — harmless, because that only
# happens as the process is going down, and SQLAlchemy reopens connections on
# demand if a late request arrives.
_ENGINES: dict[tuple[str, bool], AsyncEngine] = {}


def create_engine(database_url: str, *, echo: bool = False) -> AsyncEngine:
    key = (database_url, echo)
    cached = _ENGINES.get(key)
    if cached is not None:
        return cached
    # Sized for the whole process now, not per service. The old per-engine 10+20
    # was dangerous precisely because it multiplied by nine; one shared pool does
    # not, so it can afford to be wider than the old 2+3 without going near the
    # server's 100-connection limit.
    pool_size = int(os.getenv("DB_POOL_SIZE", "8"))
    max_overflow = int(os.getenv("DB_MAX_OVERFLOW", "8"))
    engine = create_async_engine(
        database_url,
        echo=echo,
        pool_pre_ping=True,      # drop dead connections
        pool_size=pool_size,
        max_overflow=max_overflow,
        # The DB is remote and the link drops the occasional SYN. Recycling every
        # 5 min meant any quiet spell forced a fresh dial on the next request --
        # and a dial that loses its SYN stalls for 40s+, which is long enough for
        # the login page to give up. Hold connections for 30 min instead so the
        # warm pool absorbs normal idle gaps. Slot pressure is not the constraint:
        # one shared pool of 8+8 is well inside the server's 100.
        pool_recycle=int(os.getenv("DB_POOL_RECYCLE", "1800")),
        pool_timeout=15,         # fail fast instead of hanging when the pool is busy
        connect_args=_connect_args(),
    )
    _ENGINES[key] = engine
    return engine


def create_session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


# The database role that sees every school's rows (BYPASSRLS, NOLOGIN). The app
# role is a member and switches to it for one transaction at a time; created by
# tenancy-service migration 0012_rls_platform_role.
#
# It replaces the ``app.bypass_rls`` setting. Every tenant policy used to read
# ``school_id = <current school> OR app.bypass_rls = 'on'``; Postgres cannot use
# an index for that OR, so each query filtered only by row-level security read
# every school's rows to keep one school's. The policies are now just
# ``school_id = <current school>`` (index-friendly), and cross-school work runs
# as this role instead.
PLATFORM_ROLE = os.getenv("DB_PLATFORM_ROLE", "skolar_platform")
if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", PLATFORM_ROLE):
    raise RuntimeError("DB_PLATFORM_ROLE must be a plain lowercase role name")


async def enter_platform_scope(session: AsyncSession) -> None:
    """For the rest of the current transaction, see every school's rows.

    ``SET LOCAL ROLE`` ends with the transaction, like the tenant settings, so a
    pooled connection never carries it to the next request. Use only for work
    that is cross-school by design (the super admin, webhooks with no school
    context, schedulers, deliberate cross-service purges) and keep every
    statement after it explicitly scoped.
    """
    await session.execute(text(f"SET LOCAL ROLE {PLATFORM_ROLE}"))


@asynccontextmanager
async def tenant_session(
    session_factory: async_sessionmaker[AsyncSession],
    *,
    school_id: str | None = None,
    user_id: str | None = None,
    bypass_rls: bool = False,
) -> AsyncIterator[AsyncSession]:
    """Yield a session in a transaction with the RLS context variables set.

    A tenant policy allows a row when ``school_id`` matches
    ``app.current_school_id`` (a few tables also show a user their own rows by
    ``app.current_user_id``). ``bypass_rls`` runs the transaction as
    ``PLATFORM_ROLE``, which row-level security does not apply to.

    ``SET LOCAL`` / ``set_config(..., true)`` scope everything to THIS
    transaction only, so nothing leaks to the pooled connection's next user.
    """
    # NOTE: Postgres `SET LOCAL` does NOT accept bind parameters, but the
    # set_config(name, value, is_local=true) function does — same transaction
    # scope, safe from SQL injection.
    async with session_factory() as session, session.begin():
        if school_id is not None:
            await session.execute(
                text("SELECT set_config('app.current_school_id', :v, true)"),
                {"v": str(school_id)},
            )
        if user_id is not None:
            await session.execute(
                text("SELECT set_config('app.current_user_id', :v, true)"),
                {"v": str(user_id)},
            )
        if bypass_rls:
            await enter_platform_scope(session)
        yield session
