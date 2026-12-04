"""Security regression: one wrong-password count per login, taken before the check.

/login (email) and /login-by-id (school code + admission/employee number) kept
separate counts, an email key and an ``id:<school>/<code>`` key, so every login
had 10 guesses per 15 minutes on each route. And the count was read before the
password was checked and added to afterwards, so guesses sent together all got
checked. Both routes now count on the login itself, before the check.
"""

from __future__ import annotations

import pytest
from app.services import auth_service as auth_service_module
from app.services.auth_service import AuthService
from app.services.oauth_service import OAuthService
from app.services.otp_service import OtpService
from app.services.token_service import TokenService
from app.settings import get_settings
from fastapi.testclient import TestClient
from skolar_common.security import hash_password

from tests.conftest import FakeRedis, FakeRefreshRepo, FakeUserRepo

PASSWORD = "right-pass-123"


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return self.rows

    def first(self):
        return self.rows[0] if self.rows else None


class _Session:
    """Answers the school-ID lookup from a dict; everything else finds nothing."""

    def __init__(self, users: FakeUserRepo) -> None:
        self.users = users
        self.codes: dict[tuple[str, str], object] = {}

    async def execute(self, stmt, params=None):
        if "admission_no" in str(stmt):
            uid = self.codes.get((params["school_code"].lower(), params["code"].lower()))
            return _Result([(uid,)] if uid else [])
        return _Result([])

    async def get(self, _model, user_id):
        return await self.users.get_by_id(user_id)


@pytest.fixture
def env(monkeypatch):
    import app.main as main
    from app.api import deps
    from app.api.routes import auth as auth_routes

    async def _no_audit(*_a, **_k):
        return None

    # A failed sign-in writes its audit row through a session of its own, to a
    # database these tests do not have (and wait on to time out).
    monkeypatch.setattr(auth_routes, "record_auth_event_isolated", _no_audit)

    redis, users, refresh = FakeRedis(), FakeUserRepo(), FakeRefreshRepo()
    session = _Session(users)
    settings = get_settings()
    service = AuthService(
        users=users, tokens=TokenService(settings, refresh, users),
        otp=OtpService(redis), oauth=OAuthService(settings, verifiers={}),
    )
    main.app.dependency_overrides[deps.get_auth_service] = lambda: service
    main.app.dependency_overrides[deps.get_redis] = lambda: redis
    main.app.dependency_overrides[deps.get_session] = lambda: session
    prev = main.app.state.redis
    main.app.state.redis = redis
    with TestClient(main.app) as c:
        yield {"client": c, "users": users, "session": session, "redis": redis}
    main.app.dependency_overrides.clear()
    main.app.state.redis = prev


async def _student(env):
    user = await env["users"].create(email="asha@gv.edu", hashed_password=hash_password(PASSWORD))
    env["session"].codes[("gv", "adm-101")] = user.id
    return user


def _by_email(c, password):
    return c.post("/api/auth/login", json={"email": "asha@gv.edu", "password": password})


def _by_id(c, password):
    return c.post("/api/auth/login-by-id",
                  json={"school_code": "gv", "user_id": "ADM-101", "password": password})


async def test_both_ways_in_share_one_count(env):
    await _student(env)
    c = env["client"]
    assert _by_id(c, PASSWORD).status_code == 200  # the lookup works

    for _ in range(10):
        assert _by_email(c, "wrong-guess-1").status_code == 401
    # Ten guesses on the email form use up the login's allowance on the
    # school-ID form as well, even with the right password.
    assert _by_id(c, PASSWORD).status_code == 429


async def test_and_the_other_way_round(env):
    await _student(env)
    c = env["client"]
    for _ in range(10):
        assert _by_id(c, "wrong-guess-1").status_code == 401
    assert _by_email(c, PASSWORD).status_code == 429


async def test_a_right_password_clears_the_count(env):
    await _student(env)
    c = env["client"]
    for _ in range(9):
        _by_email(c, "wrong-guess-1")
    assert _by_id(c, PASSWORD).status_code == 200
    for _ in range(9):
        assert _by_email(c, "wrong-guess-1").status_code == 401
    assert _by_email(c, PASSWORD).status_code == 200


async def test_an_unknown_name_is_limited_the_same_way(env):
    c = env["client"]
    for _ in range(10):
        r = c.post("/api/auth/login", json={"email": "nobody@gv.edu", "password": "x-guess-1"})
        assert r.status_code == 401
    r = c.post("/api/auth/login", json={"email": "nobody@gv.edu", "password": "x-guess-1"})
    assert r.status_code == 429


async def test_the_attempt_is_counted_before_the_password_is_checked(env, monkeypatch):
    """Concurrent guesses can only be stopped if each one is on the count
    before its password is checked."""
    await _student(env)
    redis = env["redis"]
    seen: list[int] = []
    real = auth_service_module.verify_password

    def spy(plain, hashed):
        seen.append(sum(int(v) for k, v in redis.store.items() if k.startswith("rlf:login:acct:")))
        return real(plain, hashed)

    monkeypatch.setattr(auth_service_module, "verify_password", spy)
    assert _by_email(env["client"], "wrong-guess-1").status_code == 401
    assert seen == [1]
