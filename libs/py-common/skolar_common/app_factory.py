"""Factory that assembles a consistent FastAPI app for every service.

Centralizing this means all services get identical CORS, middleware (request id,
security headers), error handling, logging, OpenAPI metadata, and rate-limit
plumbing — no drift.
"""

from __future__ import annotations

from collections.abc import Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from .config import BaseServiceSettings
from .exceptions import register_exception_handlers
from .logging import configure_logging
from .middleware import RequestContextMiddleware, SecurityHeadersMiddleware


def create_app(
    *,
    settings: BaseServiceSettings,
    version: str = "0.1.0",
    on_startup: Callable | None = None,
    on_shutdown: Callable | None = None,
    redis=None,
) -> FastAPI:
    configure_logging(level=settings.log_level, json_logs=settings.is_production)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        if on_startup:
            await on_startup()
        yield
        if on_shutdown:
            await on_shutdown()

    # The interactive docs and the schema behind them are a complete map of the
    # API. Off in production unless ENABLE_API_DOCS=1 (see
    # BaseServiceSettings.api_docs_enabled); backend/server.py builds its
    # aggregated app here too, so it follows the same rule.
    docs = _api_docs_enabled(settings)
    app = FastAPI(
        title=settings.service_name,
        version=version,
        docs_url="/docs" if docs else None,
        redoc_url="/redoc" if docs else None,
        openapi_url="/openapi.json" if docs else None,
        lifespan=lifespan,
    )

    # Rate limiters and other deps read the Redis client from app.state.
    app.state.redis = redis

    # Middleware runs bottom-up on the way in; declare inner-most last.
    # Compress anything worth compressing. Every response in the product went
    # over the wire raw — a client asking for `Accept-Encoding: gzip` got 220 KB
    # of JSON and no Content-Encoding header — which on a phone is seconds, not
    # bytes. 500 is the floor because below roughly that the gzip header costs
    # more than it saves.
    app.add_middleware(GZipMiddleware, minimum_size=500)
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID"],
    )

    register_exception_handlers(app)
    _apply_openapi_security(app)
    return app


def _api_docs_enabled(settings: BaseServiceSettings) -> bool:
    enabled = getattr(settings, "api_docs_enabled", None)
    if isinstance(enabled, bool):
        return enabled
    # A settings object that predates the property: production means off.
    return getattr(settings, "environment", "development") != "production" or bool(
        getattr(settings, "enable_api_docs", False)
    )


def _apply_openapi_security(app: FastAPI) -> None:
    """Advertise the Bearer JWT scheme in the OpenAPI/Swagger docs."""
    from fastapi.openapi.utils import get_openapi

    def custom_openapi() -> dict:
        if app.openapi_schema:
            return app.openapi_schema
        schema = get_openapi(title=app.title, version=app.version, routes=app.routes)
        schema.setdefault("components", {}).setdefault("securitySchemes", {})[
            "BearerAuth"
        ] = {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}
        # Applied globally; public routes simply ignore it.
        schema["security"] = [{"BearerAuth": []}]
        app.openapi_schema = schema
        return schema

    app.openapi = custom_openapi  # type: ignore[method-assign]
