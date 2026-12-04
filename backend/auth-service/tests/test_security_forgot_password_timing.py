"""Security regression: forgot-password answers as fast for an unknown address.

The reply was the same either way, but the route waited for the e-mail to be
sent only when the address had an account, so the time it took to answer told
anyone which addresses are registered. The link is now made and mailed in a
background task, after the reply, so both answers take the same work.
"""

from __future__ import annotations

import pytest
from app.api.routes import auth as auth_routes
from app.services.auth_service import AuthService
from app.services.oauth_service import OAuthService
from app.services.otp_service import OtpService
from app.services.token_service import TokenService
from app.settings import get_settings
from fastapi import BackgroundTasks
from skolar_common.security import hash_password
from starlette.requests import Request

from tests.conftest import FakeRedis, FakeRefreshRepo, FakeUserRepo


class ResetRedis(FakeRedis):
    async def getdel(self, k):
        return self.store.pop(k, None)


@pytest.fixture
def env(monkeypatch):
    redis, users = ResetRedis(), FakeUserRepo()
    settings = get_settings()
    service = AuthService(
        users=users, tokens=TokenService(settings, FakeRefreshRepo(), users),
        otp=OtpService(redis), oauth=OAuthService(settings, verifiers={}),
    )
    sent: list[str] = []
    audited: list[dict] = []

    async def fake_send(_settings, *, to, link, minutes):
        sent.append(to)
        return True

    async def fake_audit(_factory, **kw):
        audited.append(kw)

    monkeypatch.setattr(auth_routes, "send_password_reset_link_email", fake_send)
    monkeypatch.setattr(auth_routes, "record_auth_event_isolated", fake_audit)
    monkeypatch.setattr(auth_routes, "get_session_factory", lambda: None)
    return {"svc": service, "users": users, "redis": redis, "settings": settings,
            "sent": sent, "audited": audited}


def _request() -> Request:
    return Request({
        "type": "http", "method": "POST", "path": "/api/auth/forgot-password",
        "headers": [(b"host", b"testserver")], "query_string": b"",
        "client": ("203.0.113.9", 5000), "server": ("testserver", 80), "scheme": "http",
    })


async def _ask(env, email: str) -> tuple[object, BackgroundTasks]:
    background = BackgroundTasks()
    reply = await auth_routes.forgot_password(
        auth_routes.ForgotPasswordRequest(email=email), _request(), background,
        svc=env["svc"], redis=env["redis"], settings=env["settings"],
    )
    return reply, background


async def test_the_reply_does_not_wait_for_the_mail(env):
    await env["users"].create(email="t1@school.edu", hashed_password=hash_password("old-pass-1"))
    known, later = await _ask(env, "t1@school.edu")
    unknown, nothing = await _ask(env, "nobody@school.edu")

    assert known == unknown
    # Nothing was mailed before the reply went out, for either address.
    assert env["sent"] == []
    await later()
    await nothing()
    assert env["sent"] == ["t1@school.edu"]
    # Still on the record, with whether the mail went out.
    (row,) = env["audited"]
    assert row["action"] == "auth.password_reset_requested"
    assert row["detail"] == {"emailed": True}


async def test_a_mail_failure_is_recorded_not_raised(env, monkeypatch):
    async def broken(_settings, **_kw):
        raise ConnectionError("smtp is down")

    monkeypatch.setattr(auth_routes, "send_password_reset_link_email", broken)
    await env["users"].create(email="t1@school.edu", hashed_password=hash_password("old-pass-1"))
    _, later = await _ask(env, "t1@school.edu")
    await later()
    (row,) = env["audited"]
    assert row["detail"] == {"emailed": False}
