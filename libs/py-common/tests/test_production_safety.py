"""Production must not start on default secrets, nor publish its API docs, and
internal-token checks must be constant-time.

Each test here failed against the code before the fix.
"""

from __future__ import annotations

import ast
import hmac
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException, status
from fastapi.testclient import TestClient
from skolar_common.app_factory import create_app
from skolar_common.config import BaseServiceSettings

REPO = Path(__file__).resolve().parents[3]

STRONG_JWT = "j" * 64
STRONG_INTERNAL = "i" * 64


def _settings(**over) -> BaseServiceSettings:
    values = {
        "database_url": "postgresql+asyncpg://u:p@localhost/db",
        "jwt_secret_key": STRONG_JWT,
        "internal_service_token": STRONG_INTERNAL,
        "environment": "production",
    }
    values.update(over)
    return BaseServiceSettings(_env_file=None, **values)


# --------------------------------------------------------------------------- #
# 4. Default / placeholder secrets refused in production
# --------------------------------------------------------------------------- #


def test_production_with_strong_secrets_starts():
    assert _settings().is_production


@pytest.mark.parametrize("environment", ["development", "staging"])
def test_outside_production_the_defaults_still_work(environment):
    s = BaseServiceSettings(
        _env_file=None, environment=environment,
        database_url="postgresql+asyncpg://u:p@localhost/db",
        jwt_secret_key="dev-secret-16chr",
    )
    assert s.internal_service_token == "dev-internal-token-change-me"


@pytest.mark.parametrize("over, names", [
    # the built-in development default for the internal token
    ({"internal_service_token": "dev-internal-token-change-me"}, ["INTERNAL_SERVICE_TOKEN"]),
    # the .env.example placeholders — long enough for the old min_length=16
    ({"jwt_secret_key": "CHANGE_ME_generate_with_openssl_rand_hex_32"}, ["JWT_SECRET_KEY"]),
    ({"internal_service_token": "CHANGE_ME_generate_with_openssl_rand_hex_32"},
     ["INTERNAL_SERVICE_TOKEN"]),
    # any other setting still carrying a placeholder
    ({"mqtt_password": "CHANGE_ME_matches_infra_env_MQTT_PASSWORD"}, ["MQTT_PASSWORD"]),
    # too short
    ({"jwt_secret_key": "x" * 31}, ["JWT_SECRET_KEY"]),
    ({"internal_service_token": "y" * 31}, ["INTERNAL_SERVICE_TOKEN"]),
])
def test_production_refuses_weak_or_placeholder_secrets(over, names):
    with pytest.raises(RuntimeError) as exc:
        _settings(**over)
    message = str(exc.value)
    for name in names:
        assert name in message
    # The message names settings, never their values.
    for value in over.values():
        assert value not in message


def test_production_refuses_the_default_internal_token_when_left_unset(monkeypatch):
    monkeypatch.delenv("INTERNAL_SERVICE_TOKEN", raising=False)
    with pytest.raises(RuntimeError, match="INTERNAL_SERVICE_TOKEN"):
        BaseServiceSettings(
            _env_file=None, environment="production",
            database_url="postgresql+asyncpg://u:p@localhost/db", jwt_secret_key=STRONG_JWT,
        )


def test_production_check_runs_from_the_environment(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("JWT_SECRET_KEY", "CHANGE_ME_generate_with_openssl_rand_hex_32")
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", STRONG_INTERNAL)
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        BaseServiceSettings(_env_file=None)


# --------------------------------------------------------------------------- #
# 6. API docs off in production unless ENABLE_API_DOCS=1
# --------------------------------------------------------------------------- #

_DOC_PATHS = ("/docs", "/redoc", "/openapi.json")


def _doc_statuses(settings) -> dict[str, int]:
    client = TestClient(create_app(settings=settings))
    return {p: client.get(p).status_code for p in _DOC_PATHS}


def test_api_docs_are_not_served_in_production():
    assert _doc_statuses(_settings()) == {p: 404 for p in _DOC_PATHS}


def test_api_docs_can_be_switched_on_in_production():
    assert _doc_statuses(_settings(enable_api_docs=True)) == {p: 200 for p in _DOC_PATHS}


@pytest.mark.parametrize("environment", ["development", "staging"])
def test_api_docs_are_served_outside_production(environment):
    assert _doc_statuses(_settings(environment=environment)) == {p: 200 for p in _DOC_PATHS}


def test_enable_api_docs_reads_from_the_environment(monkeypatch):
    monkeypatch.setenv("ENABLE_API_DOCS", "1")
    s = _settings()
    assert s.enable_api_docs is True
    assert _doc_statuses(s)["/docs"] == 200


# --------------------------------------------------------------------------- #
# 8. content-service compares the internal token in constant time
# --------------------------------------------------------------------------- #


def _content_internal_guard(spy):
    """content-service's ``_internal`` dependency, compiled on its own from the
    real source (importing the service would pull in its database layer), with
    ``hmac`` swapped for a spy."""
    path = REPO / "backend" / "content-service" / "app" / "api.py"
    tree = ast.parse(path.read_text(encoding="utf-8"))
    fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "_internal")
    module = ast.fix_missing_locations(ast.Module(body=[fn], type_ignores=[]))
    ns = {
        "hmac": spy,
        "Header": lambda default=None, **_: default,
        "HTTPException": HTTPException,
        "status": status,
        "get_settings": lambda: SimpleNamespace(internal_service_token="the-real-internal-token"),
    }
    exec(compile(module, str(path), "exec"), ns)  # noqa: S102 — our own source
    return ns["_internal"]


def test_content_service_internal_token_uses_compare_digest():
    calls: list[tuple] = []

    class Spy:
        @staticmethod
        def compare_digest(a, b):
            calls.append((a, b))
            return hmac.compare_digest(a, b)

    guard = _content_internal_guard(Spy)
    assert guard("the-real-internal-token") is None
    assert calls, "the token must be compared with hmac.compare_digest"
    for bad in ("the-real-internal-tokem", "", None, "tökén-with-non-ascii"):
        with pytest.raises(HTTPException) as exc:
            guard(bad)
        assert exc.value.status_code == 401
