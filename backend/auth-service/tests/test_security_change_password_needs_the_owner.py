"""Security regression: only the login's owner sets its password from a session.

/api/auth/change-password asked for no current password when the login had
none (a Google or Microsoft sign-in), so any access token for it set one: a
principal's "Log in as" session included, which turned 30 minutes in a
teacher's portal into that teacher's password. A "Log in as" session can't
change the password now, and a login with no password gets its first one
through a reset link sent to its own address.
"""

from __future__ import annotations

from datetime import timedelta

import pytest
from app.services.auth_service import AuthService
from app.services.oauth_service import OAuthService
from app.services.otp_service import OtpService
from app.services.token_service import TokenService
from app.settings import get_settings
from fastapi.testclient import TestClient
from skolar_common.exceptions import ForbiddenError
from skolar_common.security import create_token, hash_password, verify_password

from tests.conftest import FakeRedis, FakeRefreshRepo, FakeUserRepo


class _Session:
    def __init__(self, users: FakeUserRepo) -> None:
        self.users = users

    async def get(self, _model, user_id):
        return await self.users.get_by_id(user_id)

    async def execute(self, *_a, **_k):
        return None


@pytest.fixture
def env():
    import app.main as main
    from app.api import deps

    redis, users = FakeRedis(), FakeUserRepo()
    settings = get_settings()
    service = AuthService(
        users=users, tokens=TokenService(settings, FakeRefreshRepo(), users),
        otp=OtpService(redis), oauth=OAuthService(settings, verifiers={}),
    )
    main.app.dependency_overrides[deps.get_auth_service] = lambda: service
    main.app.dependency_overrides[deps.get_redis] = lambda: redis
    main.app.dependency_overrides[deps.get_session] = lambda: _Session(users)
    prev = main.app.state.redis
    main.app.state.redis = redis
    with TestClient(main.app) as c:
        yield {"client": c, "users": users, "svc": service, "settings": settings}
    main.app.dependency_overrides.clear()
    main.app.state.redis = prev


def _token(settings, user, **claims) -> str:
    return create_token(
        subject=str(user.id), secret=settings.jwt_secret_key, algorithm=settings.jwt_algorithm,
        expires_delta=timedelta(minutes=15), token_type="access",
        extra_claims={"email": user.email, **claims},
    )


def _change(env, token, current="anything-1", new="taken-over-1"):
    return env["client"].post(
        "/api/auth/change-password", headers={"Authorization": f"Bearer {token}"},
        json={"current_password": current, "new_password": new},
    )


async def test_a_log_in_as_session_cannot_set_the_password(env):
    teacher = await env["users"].create(email="t@gv.edu", hashed_password=None,
                                        auth_provider="google")
    token = _token(env["settings"], teacher, sch="s1", role="teacher", imp="principal-id")
    r = _change(env, token)
    assert r.status_code == 403
    assert teacher.hashed_password is None


async def test_nor_change_one_it_does_not_know(env):
    teacher = await env["users"].create(email="t@gv.edu",
                                        hashed_password=hash_password("teacher-own-1"))
    token = _token(env["settings"], teacher, sch="s1", role="teacher", imp="principal-id")
    assert _change(env, token, current="teacher-own-1").status_code == 403
    assert verify_password("teacher-own-1", teacher.hashed_password)


async def test_a_login_with_no_password_sets_one_by_reset_link(env):
    user = await env["users"].create(email="g@gmail.com", hashed_password=None,
                                     auth_provider="google")
    r = _change(env, _token(env["settings"], user))
    assert r.status_code == 403
    assert "Forgot password" in r.json()["error"]["message"]
    assert user.hashed_password is None


async def test_the_service_refuses_it_too(env):
    user = await env["users"].create(email="g@gmail.com", hashed_password=None)
    with pytest.raises(ForbiddenError):
        await env["svc"].change_password(user=user, current="x", new="new-pass-22")


async def test_the_owner_still_changes_their_password(env):
    user = await env["users"].create(email="o@gv.edu", hashed_password=hash_password("old-pass-1"))
    r = _change(env, _token(env["settings"], user), current="old-pass-1", new="new-pass-22")
    assert r.status_code == 200, r.text
    assert verify_password("new-pass-22", user.hashed_password)
