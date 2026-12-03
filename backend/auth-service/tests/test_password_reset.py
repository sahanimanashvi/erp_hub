"""Forgot-password links, through the real routes with in-memory fakes.

What must hold: a request changes nothing about the account; the reply is the
same whether or not the address exists; the token is mailed but never stored in
the clear; a link works once, only for its own account, not after a newer link
or a password change, and signs every session out when used.
"""

from __future__ import annotations

import hashlib
from urllib.parse import parse_qs, urlsplit

import pytest
from app.services.auth_service import AuthService
from app.services.oauth_service import OAuthService
from app.services.otp_service import OtpService
from app.services.token_service import TokenService
from app.settings import get_settings
from fastapi.testclient import TestClient
from skolar_common.security import hash_password, verify_password

from tests.conftest import FakeRedis, FakeRefreshRepo, FakeUserRepo


class ResetRedis(FakeRedis):
    async def getdel(self, k):
        return self.store.pop(k, None)


@pytest.fixture
def env(monkeypatch):
    import app.main as main
    from app.api import deps
    from app.api.routes import auth as auth_routes

    redis = ResetRedis()
    users = FakeUserRepo()
    refresh = FakeRefreshRepo()
    settings = get_settings()
    service = AuthService(
        users=users,
        tokens=TokenService(settings, refresh, users),
        otp=OtpService(redis),
        oauth=OAuthService(settings, verifiers={}),
    )
    sent: list[dict] = []

    async def fake_send(_settings, *, to, link, minutes):
        sent.append({"to": to, "link": link, "minutes": minutes})
        return True

    monkeypatch.setattr(auth_routes, "send_password_reset_link_email", fake_send)
    main.app.dependency_overrides[deps.get_auth_service] = lambda: service
    main.app.dependency_overrides[deps.get_redis] = lambda: redis
    prev = main.app.state.redis
    main.app.state.redis = redis
    with TestClient(main.app) as c:
        yield {"client": c, "users": users, "refresh": refresh, "redis": redis, "sent": sent}
    main.app.dependency_overrides.clear()
    main.app.state.redis = prev


async def _make_user(users: FakeUserRepo, email: str, password: str, **kw):
    return await users.create(email=email, hashed_password=hash_password(password), **kw)


def _token(link: str) -> str:
    return parse_qs(urlsplit(link).fragment)["token"][0]


async def test_request_changes_nothing_and_reply_is_the_same(env):
    c, users = env["client"], env["users"]
    user = await _make_user(users, "t1@school.edu", "old-password-1")
    before = user.hashed_password

    known = c.post("/api/auth/forgot-password", json={"email": "t1@school.edu"})
    unknown = c.post("/api/auth/forgot-password", json={"email": "nobody@school.edu"})
    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json()
    # Nothing about the account changed: the old password still works.
    assert user.hashed_password == before
    assert len(env["sent"]) == 1 and env["sent"][0]["to"] == "t1@school.edu"


async def test_token_is_stored_hashed_and_in_the_fragment(env):
    c, users, redis = env["client"], env["users"], env["redis"]
    await _make_user(users, "t1@school.edu", "old-password-1")
    c.post("/api/auth/forgot-password", json={"email": "t1@school.edu"})
    link = env["sent"][0]["link"]
    parts = urlsplit(link)
    assert parts.path.endswith("/reset-password") and not parts.query
    token = _token(link)
    assert len(token) >= 40
    blob = " ".join(list(redis.store.keys()) + list(redis.store.values()))
    assert token not in blob
    assert hashlib.sha256(token.encode()).hexdigest() in blob


async def test_link_sets_password_once_and_signs_out(env):
    c, users, refresh = env["client"], env["users"], env["refresh"]
    user = await _make_user(users, "t1@school.edu", "old-password-1")
    login = c.post("/api/auth/login", json={"email": "t1@school.edu", "password": "old-password-1"})
    assert login.status_code == 200
    c.post("/api/auth/forgot-password", json={"email": "t1@school.edu"})
    token = _token(env["sent"][0]["link"])

    r = c.post("/api/auth/reset-password", json={"token": token, "new_password": "brand-new-pass"})
    assert r.status_code == 200, r.text
    assert verify_password("brand-new-pass", user.hashed_password)
    assert all(t.revoked for t in refresh.by_jti.values() if t.user_id == user.id)

    again = c.post("/api/auth/reset-password", json={"token": token, "new_password": "another-pass-2"})
    assert again.status_code == 401
    assert verify_password("brand-new-pass", user.hashed_password)


async def test_newer_link_or_password_change_kills_the_old_one(env):
    c, users = env["client"], env["users"]
    user = await _make_user(users, "t1@school.edu", "old-password-1")
    c.post("/api/auth/forgot-password", json={"email": "t1@school.edu"})
    c.post("/api/auth/forgot-password", json={"email": "t1@school.edu"})
    first, second = (_token(m["link"]) for m in env["sent"])
    assert c.post("/api/auth/reset-password",
                  json={"token": first, "new_password": "brand-new-pass"}).status_code == 401

    # The password changes some other way after the link was sent.
    user.hashed_password = hash_password("changed-elsewhere")
    assert c.post("/api/auth/reset-password",
                  json={"token": second, "new_password": "brand-new-pass"}).status_code == 401
    assert verify_password("changed-elsewhere", user.hashed_password)


async def test_garbage_token_and_per_address_limit(env):
    c, users = env["client"], env["users"]
    await _make_user(users, "t1@school.edu", "old-password-1")
    bad = c.post("/api/auth/reset-password", json={"token": "x" * 43, "new_password": "brand-new-pass"})
    assert bad.status_code == 401

    # Three per address per hour; the IP limiter (3/min) is keyed by client IP,
    # so vary it to reach the per-address cap.
    for i in range(5):
        c.post("/api/auth/forgot-password", json={"email": "t1@school.edu"},
               headers={"x-forwarded-for": f"10.0.0.{i}"})
    assert len(env["sent"]) == 3


async def test_super_admin_gets_no_link(env):
    c, users = env["client"], env["users"]
    await _make_user(users, "root@skolar.ai", "old-password-1", is_superadmin=True)
    r = c.post("/api/auth/forgot-password", json={"email": "root@skolar.ai"})
    assert r.status_code == 200
    assert env["sent"] == []
