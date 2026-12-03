"""backend/server.py: the maintenance and plan-module guards trust only VERIFIED
tokens, the plan cache is bounded, and the aggregated app hides its API docs in
production like every service does.

server.py mounts every service at import. Here it is imported with service
mounting stubbed out (each ``app.main`` import fails, which server.py records
and moves past), with ``backend/.env`` NOT loaded, and on a fresh module object
per test — so only the gateway shell and its middlewares are under test.

Each test here failed against the code before the fix.
"""

from __future__ import annotations

import asyncio
import base64
import importlib
import importlib.util
import json
import sys
import time
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
import structlog
from fastapi.testclient import TestClient
from jose import jwt

REPO = Path(__file__).resolve().parents[3]
SERVER = REPO / "backend" / "server.py"
SECRET = "server-guard-test-secret-0123456789abcdef"

# A path that belongs to a plan module, and one that belongs to none.
MODULE_PATH = "/api/erp/admissions"
PLAIN_PATH = "/api/website/enquiry"


def _load_server(**env: str):
    saved_path = list(sys.path)
    saved_log_config = structlog.get_config()
    real_import = importlib.import_module

    def no_services(name, package=None):
        if name == "app.main":
            raise ImportError("services are not mounted in this test")
        return real_import(name, package)

    try:
        with pytest.MonkeyPatch.context() as mp:
            mp.setenv("JWT_SECRET_KEY", SECRET)
            mp.setenv("JWT_ALGORITHM", "HS256")
            mp.setenv("CP_ENABLED", "false")
            mp.setenv("HOLIDAY_REMINDER_DAYS", "0")
            for k, v in env.items():
                mp.setenv(k, v)
            mp.setattr(importlib, "import_module", no_services)
            import dotenv

            mp.setattr(dotenv, "load_dotenv", lambda *a, **k: False)
            spec = importlib.util.spec_from_file_location(
                f"skolar_server_under_test_{uuid.uuid4().hex}", SERVER)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
        return module
    finally:
        sys.path[:] = saved_path
        structlog.configure(**saved_log_config)
        for name in [m for m in sys.modules if m == "app" or m.startswith("app.")]:
            del sys.modules[name]


@pytest.fixture
def srv():
    return _load_server()


def _signed(**claims) -> str:
    base = {"sub": str(uuid.uuid4()), "type": "access",
            "iat": int(time.time()), "exp": int(time.time()) + 600}
    base.update(claims)
    return jwt.encode(base, SECRET, algorithm="HS256")


def _unsigned(**claims) -> str:
    def seg(obj) -> str:
        return base64.urlsafe_b64encode(json.dumps(obj).encode()).rstrip(b"=").decode()

    return f"{seg({'alg': 'none', 'typ': 'JWT'})}.{seg(claims)}."


def _wrong_key(**claims) -> str:
    return jwt.encode({"type": "access", "exp": int(time.time()) + 600, **claims},
                      "an-attacker-chose-this-secret-0123456789", algorithm="HS256")


def _maintenance_on(srv, monkeypatch) -> None:
    async def state() -> dict:
        return {"enabled": True, "allow_superadmin": True}

    monkeypatch.setattr(srv, "_maintenance_state", state)


# --------------------------------------------------------------------------- #
# Maintenance gate
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize("forged", [
    _unsigned(role="superadmin", is_superadmin=True, type="access"),
    _wrong_key(role="superadmin", is_superadmin=True),
])
def test_forged_superadmin_token_does_not_pass_maintenance(srv, monkeypatch, forged):
    _maintenance_on(srv, monkeypatch)
    c = TestClient(srv.app)
    r = c.post(PLAIN_PATH, headers={"Authorization": f"Bearer {forged}"})
    assert r.status_code == 503, r.text
    c.cookies.set("access_token", forged)
    assert c.post(PLAIN_PATH).status_code == 503


def test_signed_superadmin_token_passes_maintenance(srv, monkeypatch):
    _maintenance_on(srv, monkeypatch)
    c = TestClient(srv.app)
    token = _signed(role="superadmin", is_superadmin=True)
    # Past the gate: no such route in this stripped-down app, so 404 not 503.
    assert c.post(PLAIN_PATH, headers={"Authorization": f"Bearer {token}"}).status_code == 404
    c.cookies.set("access_token", token)  # cookie auth works too
    assert c.post(PLAIN_PATH).status_code == 404


def test_signed_refresh_token_does_not_pass_maintenance(srv, monkeypatch):
    _maintenance_on(srv, monkeypatch)
    token = _signed(role="superadmin", is_superadmin=True, type="refresh")
    r = TestClient(srv.app).post(PLAIN_PATH, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 503


def test_expired_superadmin_token_does_not_pass_maintenance(srv, monkeypatch):
    _maintenance_on(srv, monkeypatch)
    token = _signed(role="superadmin", exp=int(time.time()) - 5)
    r = TestClient(srv.app).post(PLAIN_PATH, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 503


# --------------------------------------------------------------------------- #
# Plan-module gate
# --------------------------------------------------------------------------- #


class _PlanDB:
    """A tenancy session factory whose every school has the exams module only."""

    def __init__(self) -> None:
        self.lookups: list = []

    def __call__(self):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc) -> bool:
        return False

    async def execute(self, stmt, params=None):
        if "FROM schools" not in str(stmt):  # the maintenance read shares this factory
            return SimpleNamespace(scalar_one_or_none=lambda: None)
        self.lookups.append(params)
        return SimpleNamespace(scalar_one_or_none=lambda: ["exams"])


def test_forged_school_claim_is_not_looked_up_or_cached(srv, monkeypatch):
    db = _PlanDB()
    monkeypatch.setattr(srv, "_tenancy_session_factory", db)
    c = TestClient(srv.app)
    for _ in range(3):
        forged = _unsigned(sch=str(uuid.uuid4()), role="principal", type="access")
        r = c.get(MODULE_PATH, headers={"Authorization": f"Bearer {forged}"})
        assert r.status_code == 404, r.text  # treated as no token: passed to the route
    assert db.lookups == []
    assert len(srv._modules_cache) == 0


def test_signed_token_is_still_held_to_its_plan(srv, monkeypatch):
    db = _PlanDB()
    monkeypatch.setattr(srv, "_tenancy_session_factory", db)
    school = str(uuid.uuid4())
    token = _signed(sch=school, role="principal")
    c = TestClient(srv.app)
    r = c.get(MODULE_PATH, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "module_not_in_plan"
    # Header first, then the cookie — the order the routes use.
    c2 = TestClient(srv.app)
    c2.cookies.set("access_token", token)
    assert c2.get(MODULE_PATH).status_code == 403
    assert db.lookups == [{"id": school}]  # second call served from the cache


def test_modules_cache_is_a_bounded_lru(srv, monkeypatch):
    monkeypatch.setattr(srv, "_tenancy_session_factory", None)

    async def fill() -> None:
        await srv._school_modules("keep-me")
        for i in range(10_000):
            await srv._school_modules(f"school-{i}")
            if i % 1000 == 0:
                await srv._school_modules("keep-me")  # recently used: survives

    asyncio.run(fill())
    assert len(srv._modules_cache) <= 5000
    assert "keep-me" in srv._modules_cache
    assert "school-9999" in srv._modules_cache
    assert "school-0" not in srv._modules_cache


# --------------------------------------------------------------------------- #
# API docs on the aggregated app
# --------------------------------------------------------------------------- #


def test_aggregated_app_hides_api_docs_in_production():
    srv = _load_server(ENVIRONMENT="production", INTERNAL_SERVICE_TOKEN="t" * 64)
    c = TestClient(srv.app)
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert c.get(path).status_code == 404, path
    assert c.get("/").json()["docs"] is None


def test_aggregated_app_docs_can_be_switched_on_in_production():
    srv = _load_server(ENVIRONMENT="production", INTERNAL_SERVICE_TOKEN="t" * 64,
                       ENABLE_API_DOCS="1")
    assert TestClient(srv.app).get("/openapi.json").status_code == 200
