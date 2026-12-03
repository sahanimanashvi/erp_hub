"""Integration tests for the Module 4 primitives via a tiny app."""

from __future__ import annotations

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from skolar_common.config import BaseServiceSettings
from skolar_common.exceptions import NotFoundError
from skolar_common.middleware import REQUEST_ID_HEADER
from skolar_common.ratelimit import RateLimiter


def _make_app(redis=None) -> FastAPI:
    from skolar_common.app_factory import create_app

    settings = BaseServiceSettings()  # type: ignore[call-arg]
    app = create_app(settings=settings, version="9.9.9", redis=redis)

    limit = RateLimiter(times=2, seconds=60, scope="test")

    @app.get("/ping")
    async def ping():
        return {"pong": True}

    @app.get("/limited", dependencies=[Depends(limit)])
    async def limited():
        return {"ok": True}

    @app.get("/boom")
    async def boom():
        raise RuntimeError("kaboom")

    @app.get("/missing")
    async def missing():
        raise NotFoundError("nope")

    return app


def test_request_id_generated_and_returned():
    with TestClient(_make_app()) as c:
        r = c.get("/ping")
        assert r.status_code == 200
        assert r.headers.get(REQUEST_ID_HEADER)  # generated


def test_request_id_propagated_when_supplied():
    with TestClient(_make_app()) as c:
        r = c.get("/ping", headers={REQUEST_ID_HEADER: "abc-123"})
        assert r.headers[REQUEST_ID_HEADER] == "abc-123"


def test_security_headers_present():
    with TestClient(_make_app()) as c:
        r = c.get("/ping")
        assert r.headers["X-Content-Type-Options"] == "nosniff"
        assert r.headers["X-Frame-Options"] == "DENY"


def test_unhandled_error_is_masked_with_request_id():
    with TestClient(_make_app(), raise_server_exceptions=False) as c:
        r = c.get("/boom")
        assert r.status_code == 500
        body = r.json()
        assert body["error"]["code"] == "internal_error"
        assert body["error"]["message"] == "An unexpected error occurred"  # no leak
        assert body["error"]["request_id"]


def test_app_error_envelope_has_request_id():
    with TestClient(_make_app()) as c:
        r = c.get("/missing")
        assert r.status_code == 404
        assert r.json()["error"]["request_id"]


def test_rate_limiter_returns_429_with_retry_after(fake_redis):
    with TestClient(_make_app(redis=fake_redis)) as c:
        assert c.get("/limited").status_code == 200
        assert c.get("/limited").status_code == 200
        r = c.get("/limited")  # 3rd within window
        assert r.status_code == 429
        assert r.json()["error"]["code"] == "rate_limited"
        assert r.headers["Retry-After"]


def test_rate_limiter_fails_open_without_redis():
    with TestClient(_make_app(redis=None)) as c:
        for _ in range(5):
            assert c.get("/limited").status_code == 200
