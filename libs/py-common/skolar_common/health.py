"""Reusable /health and /ready routers for every service.

- /health  : liveness — process is up (no dependencies checked).
- /ready   : readiness — DB + Redis reachable (gate traffic on this).
"""

from __future__ import annotations

from fastapi import APIRouter
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine


def build_health_router(
    *, service_name: str, version: str, engine: AsyncEngine | None = None,
    redis_client=None,
) -> APIRouter:
    router = APIRouter(tags=["health"])

    @router.get("/health")
    async def health() -> dict:
        return {"status": "ok", "service": service_name, "version": version}

    @router.get("/ready")
    async def ready() -> dict:
        checks: dict[str, str] = {}
        ok = True

        if engine is not None:
            try:
                async with engine.connect() as conn:
                    await conn.execute(text("SELECT 1"))
                checks["database"] = "ok"
            except Exception as exc:  # noqa: BLE001
                checks["database"] = f"error: {exc}"
                ok = False

        if redis_client is not None:
            try:
                await redis_client.ping()
                checks["redis"] = "ok"
            except Exception as exc:  # noqa: BLE001
                checks["redis"] = f"error: {exc}"
                ok = False

        return {"status": "ready" if ok else "degraded", "checks": checks}

    return router
