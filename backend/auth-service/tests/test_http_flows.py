"""End-to-end HTTP tests through the real routers, backed by in-memory fakes."""

from __future__ import annotations

import pytest
from app.services.auth_service import AuthService
from app.services.oauth_service import OAuthService, OAuthUserInfo
from app.services.otp_service import OtpService
from app.services.token_service import TokenService
from app.settings import get_settings
from fastapi.testclient import TestClient

from tests.conftest import FakeRedis, FakeRefreshRepo, FakeUserRepo


@pytest.fixture
def client():
    import app.main as main
    from app.api import deps

    shared_redis = FakeRedis()
    user_repo = FakeUserRepo()
    refresh_repo = FakeRefreshRepo()
    # These flows cover routes that are off by default (self sign-up, OTP,
    # OAuth); switch them on for this client. Default-off is covered in
    # test_signin_hardening.py.
    settings = get_settings().model_copy(update={
        "allow_self_signup": True, "otp_enabled": True,
        "google_client_id": "test-google-client",
    })

    def fake_google(_t):
        return _google()

    async def _google() -> OAuthUserInfo:
        return OAuthUserInfo(email="oauth@skolar.ai", full_name="O",
                             provider="google", email_verified=True)

    service = AuthService(
        users=user_repo,
        tokens=TokenService(settings, refresh_repo, user_repo),
        otp=OtpService(shared_redis),
        oauth=OAuthService(settings, verifiers={"google": lambda t: _google()}),
    )

    main.app.dependency_overrides[deps.get_auth_service] = lambda: service
    main.app.dependency_overrides[deps.get_redis] = lambda: shared_redis
    main.app.dependency_overrides[get_settings] = lambda: settings
    # Rate limiters read app.state.redis directly — point it at the fake too.
    prev_state_redis = main.app.state.redis
    main.app.state.redis = shared_redis
    with TestClient(main.app) as c:
        yield c
    main.app.dependency_overrides.clear()
    main.app.state.redis = prev_state_redis


def test_register_login_refresh_reuse(client):
    # register
    r = client.post("/api/auth/register",
                    json={"email": "u@skolar.ai", "password": "password123", "full_name": "U"})
    assert r.status_code == 201, r.text
    assert r.json()["access_token"]

    # login
    r = client.post("/api/auth/login", json={"email": "u@skolar.ai", "password": "password123"})
    assert r.status_code == 200
    refresh = r.json()["refresh_token"]

    # refresh rotates
    r2 = client.post("/api/auth/refresh", json={"refresh_token": refresh})
    assert r2.status_code == 200
    new_refresh = r2.json()["refresh_token"]
    assert new_refresh != refresh

    # reusing the old refresh token is rejected (theft detection)
    r3 = client.post("/api/auth/refresh", json={"refresh_token": refresh})
    assert r3.status_code == 401


def test_login_bad_credentials_returns_401(client):
    client.post("/api/auth/register",
                json={"email": "b@skolar.ai", "password": "password123", "full_name": None})
    r = client.post("/api/auth/login", json={"email": "b@skolar.ai", "password": "nope-nope-1"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "unauthorized"


def test_register_validation_error(client):
    r = client.post("/api/auth/register", json={"email": "not-an-email", "password": "x"})
    assert r.status_code == 422


def test_otp_request_and_verify(client):
    # OTP signs in to an existing account only (it no longer creates one).
    client.post("/api/auth/register",
                json={"email": "otp@skolar.ai", "password": "password123", "full_name": None})
    r = client.post("/api/auth/otp/request", json={"identifier": "otp@skolar.ai"})
    assert r.status_code == 200
    # Pull the issued code from the shared fake redis via the override.
    import app.main as main
    from app.api import deps

    redis = main.app.dependency_overrides[deps.get_redis]()
    code = redis.store["otp:code:otp@skolar.ai"]
    r2 = client.post("/api/auth/otp/verify", json={"identifier": "otp@skolar.ai", "code": code})
    assert r2.status_code == 200
    assert r2.json()["access_token"]


def test_oauth_login(client):
    r = client.post("/api/auth/oauth/google", json={"id_token": "anything"})
    assert r.status_code == 200
    assert r.json()["access_token"]


def test_me_requires_auth(client):
    r = client.get("/api/auth/me")
    assert r.status_code == 401
