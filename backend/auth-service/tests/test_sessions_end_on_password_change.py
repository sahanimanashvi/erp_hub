"""Security regression: a password change or reset ends the access tokens already out.

Both revoked the refresh tokens only, so an access token someone had stolen kept
working until its own expiry (and, through the school switch, for ever). Now
they also set the mark every service checks (skolar_common.auth.end_sessions).
"""

from __future__ import annotations

from app.services.auth_service import AuthService
from app.services.token_service import TokenService
from app.settings import get_settings
from skolar_common.security import hash_password, sessions_ended_key

from tests.conftest import FakeRedis


def _svc(user_repo, refresh_repo, redis) -> AuthService:
    settings = get_settings()
    return AuthService(
        users=user_repo,
        tokens=TokenService(settings, refresh_repo, user_repo, redis=redis),
        otp=None, oauth=None,
    )


async def test_changing_the_password_ends_every_session(user_repo, refresh_repo, redis):
    user = await user_repo.create(email="t@school.edu", hashed_password=hash_password("old-pass-1"))
    svc = _svc(user_repo, refresh_repo, redis)
    await svc.tokens.create_refresh_token(user)

    await svc.change_password(user=user, current="old-pass-1", new="new-pass-22")

    assert all(t.revoked for t in refresh_repo.by_jti.values())
    assert sessions_ended_key(user.id) in redis.store


async def test_a_reset_link_ends_every_session(user_repo, refresh_repo, redis):
    user = await user_repo.create(email="t@school.edu", hashed_password=hash_password("old-pass-1"))
    await _svc(user_repo, refresh_repo, redis).reset_password(user=user, new="new-pass-22")
    assert sessions_ended_key(user.id) in redis.store


async def test_a_redis_outage_does_not_stop_the_password_change(user_repo, refresh_repo):
    class Down(FakeRedis):
        async def set(self, k, v, ex=None):
            raise ConnectionError("redis is down")

    user = await user_repo.create(email="t@school.edu", hashed_password=hash_password("old-pass-1"))
    svc = _svc(user_repo, refresh_repo, Down())
    await svc.tokens.create_refresh_token(user)
    await svc.change_password(user=user, current="old-pass-1", new="new-pass-22")
    # The refresh tokens are still revoked, which is what stops renewal.
    assert all(t.revoked for t in refresh_repo.by_jti.values())
