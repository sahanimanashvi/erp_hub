"""Security regression: ending a user's sessions ends the access tokens already out.

A password change, a password reset and a cleared authenticator revoked the
refresh tokens, but every access token already handed out was still accepted
by every service until its own ``exp``. ``end_sessions`` marks the moment, and
``current_principal`` refuses any token of that user issued before it.
"""

from __future__ import annotations

import time
from datetime import timedelta

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from skolar_common.auth import build_auth, end_sessions
from skolar_common.exceptions import AppError
from skolar_common.rbac import Principal
from skolar_common.security import create_token, sessions_ended_key

SECRET = "test-secret-key-0123456789abcdef"


class _Redis:
    def __init__(self) -> None:
        self.store: dict[str, str] = {}

    async def get(self, k):
        return self.store.get(k)

    async def set(self, k, v, ex=None):
        self.store[k] = str(v)


class _Broken:
    async def get(self, k):
        raise ConnectionError("redis is down")


def _app(redis) -> FastAPI:
    auth = build_auth(secret=SECRET, algorithm="HS256")
    app = FastAPI()
    app.state.redis = redis

    @app.exception_handler(AppError)
    async def _err(_request, exc: AppError):
        from fastapi.responses import JSONResponse
        return JSONResponse({"message": exc.message}, status_code=exc.status_code)

    @app.get("/who")
    async def who(p: Principal = Depends(auth.current_principal)) -> dict:
        return {"user": p.user_id}

    return app


def _token(user_id: str, *, issued_ago: int = 0) -> str:
    token = create_token(subject=user_id, secret=SECRET, algorithm="HS256",
                         expires_delta=timedelta(minutes=15), token_type="access")
    if not issued_ago:
        return token
    import jwt
    claims = jwt.decode(token, SECRET, algorithms=["HS256"])
    claims["iat"] -= issued_ago
    return jwt.encode(claims, SECRET, algorithm="HS256")


def _get(client: TestClient, token: str):
    return client.get("/who", headers={"Authorization": f"Bearer {token}"})


async def test_a_token_issued_before_the_sessions_ended_is_refused():
    redis = _Redis()
    client = TestClient(_app(redis))
    stolen = _token("u1", issued_ago=60)
    assert _get(client, stolen).status_code == 200

    await end_sessions(redis, "u1")
    r = _get(client, stolen)
    assert r.status_code == 401
    assert "sign in again" in r.json()["message"]


async def test_signing_in_again_works_and_other_users_are_untouched():
    redis = _Redis()
    client = TestClient(_app(redis))
    await end_sessions(redis, "u1")
    # Issued in the same second as the change, or later: the new sign-in.
    assert _get(client, _token("u1")).status_code == 200
    assert _get(client, _token("u2", issued_ago=60)).status_code == 200


async def test_the_mark_expires_after_any_token_could_have():
    redis = _Redis()
    seen: dict = {}

    async def _set(k, v, ex=None):
        seen.update(key=k, ex=ex)

    redis.set = _set
    await end_sessions(redis, "u1")
    assert seen["key"] == sessions_ended_key("u1")
    assert seen["ex"] >= 3600  # longer than any access token, "Log in as" included


def test_a_redis_outage_does_not_sign_everyone_out():
    client = TestClient(_app(_Broken()))
    assert _get(client, _token("u1", issued_ago=60)).status_code == 200


def test_without_redis_tokens_work_as_before():
    client = TestClient(_app(None))
    assert _get(client, _token("u1", issued_ago=int(time.time()) % 100 + 1)).status_code == 200
