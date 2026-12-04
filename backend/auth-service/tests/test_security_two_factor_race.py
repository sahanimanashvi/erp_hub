"""Security regression: an authenticator code opens one session, and a challenge
takes a handful of codes.

/api/auth/login/2fa read ``totp_last_step`` and then set it, with nothing in
between to stop a second request carrying the same code from reading the same
old value: one code could open two sessions. The wrong-code count was read
before checking and added to after, so codes sent together were all tried, and
a challenge could be tried until the per-account limit ran out.
"""

from __future__ import annotations

import copy
import time
import uuid
from datetime import UTC, datetime

import pytest
from app.services import two_factor
from app.services.auth_service import AuthService
from app.services.oauth_service import OAuthService
from app.services.otp_service import OtpService
from app.services.token_service import TokenService
from app.settings import get_settings
from fastapi.testclient import TestClient

from tests.conftest import FakeRedis, FakeRefreshRepo, FakeUserRepo


class _StaleReads(FakeUserRepo):
    """Every request reads the row as it was before any of them wrote: what two
    requests sent at the same moment each see."""

    def __init__(self) -> None:
        super().__init__()
        self.snapshot: dict[uuid.UUID, object] = {}

    async def get_by_id(self, user_id):
        return copy.copy(self.snapshot[uuid.UUID(str(user_id))])


class _Session:
    async def execute(self, *_a, **_k):
        return None


@pytest.fixture
def env(monkeypatch):
    import app.main as main
    from app.api import deps
    from app.api.routes import auth as auth_routes

    async def _no_audit(*_a, **_k):
        return None

    monkeypatch.setattr(auth_routes, "record_auth_event_isolated", _no_audit)
    redis, users, refresh = FakeRedis(), _StaleReads(), FakeRefreshRepo()
    settings = get_settings()
    service = AuthService(
        users=users, tokens=TokenService(settings, refresh, users),
        otp=OtpService(redis), oauth=OAuthService(settings, verifiers={}),
    )
    main.app.dependency_overrides[deps.get_auth_service] = lambda: service
    main.app.dependency_overrides[deps.get_redis] = lambda: redis
    main.app.dependency_overrides[deps.get_session] = lambda: _Session()
    prev = main.app.state.redis
    main.app.state.redis = redis
    with TestClient(main.app) as c:
        yield {"client": c, "users": users, "redis": redis, "settings": settings}
    main.app.dependency_overrides.clear()
    main.app.state.redis = prev


async def _with_authenticator(env) -> tuple[object, str]:
    secret = two_factor.new_secret()
    user = await env["users"].create(
        email="head@gv.edu",
        totp_secret=two_factor.seal(secret, env["settings"].jwt_secret_key),
        totp_enabled_at=datetime.now(UTC),
    )
    env["users"].snapshot[user.id] = copy.copy(user)
    return user, secret


def _send(env, challenge: str, code: str):
    return env["client"].post("/api/auth/login/2fa", json={"challenge": challenge, "code": code})


async def test_one_code_opens_one_session(env):
    user, secret = await _with_authenticator(env)
    code = two_factor.code_at(secret, int(time.time() // two_factor.STEP))
    # Two sign-ins that each got the password right, racing with one code.
    first = two_factor.challenge(user, env["settings"], None)
    second = two_factor.challenge(user, env["settings"], None)

    assert _send(env, first, code).status_code == 200
    assert _send(env, second, code).status_code == 401
    assert env["users"].by_id[user.id].totp_last_step is not None


async def test_a_challenge_takes_five_codes_at_most(env):
    user, secret = await _with_authenticator(env)
    challenge = two_factor.challenge(user, env["settings"], None)
    for _ in range(two_factor.CHALLENGE_ATTEMPTS):
        assert _send(env, challenge, "000000").status_code == 401
    right = two_factor.code_at(secret, int(time.time() // two_factor.STEP))
    r = _send(env, challenge, right)
    assert r.status_code == 401
    assert r.json()["error"]["message"] == two_factor.EXPIRED
    # A new password step gives a new challenge.
    fresh = two_factor.challenge(user, env["settings"], None)
    assert _send(env, fresh, right).status_code == 200


async def test_the_code_is_counted_before_it_is_checked(env, monkeypatch):
    user, _ = await _with_authenticator(env)
    redis, seen = env["redis"], []
    real = two_factor.matching_step

    def spy(*a, **k):
        seen.append(int(redis.store.get(f"rlf:login:acct:2fa:{user.id}", "0")))
        return real(*a, **k)

    monkeypatch.setattr(two_factor, "matching_step", spy)
    _send(env, two_factor.challenge(user, env["settings"], None), "000000")
    assert seen == [1]
