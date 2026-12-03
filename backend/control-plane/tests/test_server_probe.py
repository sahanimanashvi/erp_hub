"""Servers page: test an address before saving it, and keep the primary server reachable.

A wrong backend address used to be saved silently and only found by pressing
Check; editing an existing server's address to one holding another key would
have cut it off. And disabling the primary server would have dropped it from
sign-in routing, locking everyone on it out, the super admin included.
"""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import httpx  # noqa: E402
import pytest  # noqa: E402
from app import cells, crypto  # noqa: E402
from app.api.routes import admin  # noqa: E402
from app.settings import get_settings  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

KEY = "cell_the-right-key"
ERP_HEALTH = {"status": "ok", "service": "backend", "loaded": ["auth-service", "tenancy-service"]}
SUPER = Principal(user_id=str(uuid.uuid4()), role=Role.SUPERADMIN)


def _serve(monkeypatch, handler):
    """Route every httpx client in cells through ``handler`` instead of the network."""
    real = httpx.AsyncClient

    def client(*a, **kw):
        return real(*a, transport=httpx.MockTransport(handler), **kw)

    monkeypatch.setattr(cells.httpx, "AsyncClient", client)


def _erp(*, cell_key: str | None):
    """A Skolar backend whose cell API holds ``cell_key`` (None: not set up yet)."""

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/health":
            return httpx.Response(200, json=ERP_HEALTH)
        if req.url.path == "/api/cell/health":
            if cell_key is None:
                return httpx.Response(404, json={"detail": "Not found"})
            if req.headers.get("X-Cell-Key") != cell_key:
                return httpx.Response(401, json={"detail": "Invalid cell key"})
            return httpx.Response(200, json={"status": "ok", "schools": 3})
        return httpx.Response(404)

    return handler


def _server() -> SimpleNamespace:
    return SimpleNamespace(
        code="mumbai-2", api_url="http://10.0.0.12:8000", secret_enc=crypto.encrypt(KEY)
    )


async def test_nothing_answering_fails(monkeypatch):
    def down(req):
        raise httpx.ConnectError("refused", request=req)

    _serve(monkeypatch, down)
    out = await cells.probe(None, "http://10.0.0.99:8000")
    assert out["ok"] is False and "Nothing answered" in out["error"]


async def test_something_else_answering_fails(monkeypatch):
    _serve(monkeypatch, lambda req: httpx.Response(200, text="<html>nginx</html>"))
    out = await cells.probe(None, "http://10.0.0.12:80")
    assert out["ok"] is False and "not as a Skolar ERP backend" in out["error"]


async def test_backend_without_tenancy_fails(monkeypatch):
    health = {**ERP_HEALTH, "loaded": ["auth-service"]}
    _serve(monkeypatch, lambda req: httpx.Response(200, json=health))
    out = await cells.probe(None, "http://10.0.0.12:8000")
    assert out["ok"] is False and "tenancy" in out["error"]


async def test_new_server_passes_before_it_has_a_key(monkeypatch):
    _serve(monkeypatch, _erp(cell_key=None))
    assert await cells.probe(None, "http://10.0.0.12:8000/") == {"ok": True, "key": None}


async def test_existing_server_with_its_key_passes(monkeypatch):
    _serve(monkeypatch, _erp(cell_key=KEY))
    out = await cells.probe(_server(), "http://10.0.0.13:8000")
    assert out == {"ok": True, "key": "ok", "schools": 3}


async def test_existing_server_not_yet_keyed_passes_with_a_note(monkeypatch):
    _serve(monkeypatch, _erp(cell_key=None))
    assert await cells.probe(_server(), "http://10.0.0.13:8000") == {"ok": True, "key": "missing"}


async def test_address_holding_another_key_fails(monkeypatch):
    _serve(monkeypatch, _erp(cell_key="cell_someone-else"))
    out = await cells.probe(_server(), "http://10.0.0.13:8000")
    assert out["ok"] is False and out["key"] == "wrong"


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return iter(self._rows)

    def scalar_one_or_none(self):
        return None


class _DB:
    """Saves nothing; ``rows`` are the servers already registered."""

    def __init__(self, rows=()):
        self.rows = list(rows)

    async def execute(self, stmt):
        return _Result(self.rows)

    async def flush(self):
        return None


def _primary() -> SimpleNamespace:
    return SimpleNamespace(
        id=uuid.uuid4(),
        code=get_settings().self_deployment_code,
        api_url="http://127.0.0.1:8000",
        status="active",
    )


@pytest.fixture
def saving(monkeypatch):
    async def out(db, d):
        return d

    monkeypatch.setattr(admin, "_dep_out", out)

    def use(d):
        async def dep(db, deployment_id):
            return d

        monkeypatch.setattr(admin, "_dep", dep)
        return d

    return use


async def test_primary_cannot_be_disabled(saving):
    d = saving(_primary())
    with pytest.raises(AppError, match="can't be disabled"):
        await admin.update_deployment(
            str(d.id), admin.DeploymentPatch(status="disabled"), SUPER, _DB()
        )
    assert d.status == "active"


async def test_primary_can_drain(saving):
    d = saving(_primary())
    await admin.update_deployment(str(d.id), admin.DeploymentPatch(status="draining"), SUPER, _DB())
    assert d.status == "draining"


async def test_primary_address_is_not_edited_here(saving):
    d = saving(_primary())
    with pytest.raises(AppError, match="SELF_API_URL"):
        await admin.update_deployment(
            str(d.id), admin.DeploymentPatch(api_url="http://10.0.0.5:8000"), SUPER, _DB()
        )
    # Sending its current address back, as the edit form does, is fine.
    await admin.update_deployment(
        str(d.id),
        admin.DeploymentPatch(api_url="http://127.0.0.1:8000/", name="Central"),
        SUPER,
        _DB(),
    )
    assert d.name == "Central"


async def test_other_servers_can_be_disabled(saving):
    d = saving(
        SimpleNamespace(
            id=uuid.uuid4(), code="mumbai-2", api_url="http://10.0.0.12:8000", status="active"
        )
    )
    await admin.update_deployment(str(d.id), admin.DeploymentPatch(status="disabled"), SUPER, _DB())
    assert d.status == "disabled"
