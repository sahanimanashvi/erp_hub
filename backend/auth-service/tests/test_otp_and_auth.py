"""OTP lifecycle + auth-service orchestration (register/login/oauth) tests."""

from __future__ import annotations

import pytest
from app.services.auth_service import AuthService
from app.services.oauth_service import OAuthService, OAuthUserInfo
from app.services.otp_service import OtpService
from app.services.token_service import TokenService
from app.settings import get_settings
from skolar_common.exceptions import ConflictError, TooManyRequestsError, UnauthorizedError


@pytest.fixture
def auth_service(user_repo, refresh_repo, redis):
    # A provider is only enabled with a client id configured (else 404).
    settings = get_settings().model_copy(update={"google_client_id": "test-google-client"})
    fake_oauth = OAuthService(
        settings,
        verifiers={
            "google": lambda t: _fake_google(t),
        },
    )
    return AuthService(
        users=user_repo,
        tokens=TokenService(settings, refresh_repo, user_repo),
        otp=OtpService(redis),
        oauth=fake_oauth,
    )


async def _fake_google(token: str) -> OAuthUserInfo:
    if token != "valid-google-token":
        from skolar_common.exceptions import UnauthorizedError as U
        raise U("bad token")
    return OAuthUserInfo(email="oauth@skolar.ai", full_name="OAuth User",
                         provider="google", email_verified=True)


# ---- OTP ----
async def test_otp_issue_then_verify(redis):
    otp = OtpService(redis)
    await otp.issue("user@skolar.ai")
    code = redis.store["otp:code:user@skolar.ai"]
    assert await otp.verify("user@skolar.ai", code) is True
    # single-use
    assert await otp.verify("user@skolar.ai", code) is False


async def test_otp_wrong_code_fails(redis):
    otp = OtpService(redis)
    await otp.issue("user@skolar.ai")
    assert await otp.verify("user@skolar.ai", "000000") is False


async def test_otp_lockout_after_max_attempts(redis):
    otp = OtpService(redis)
    await otp.issue("user@skolar.ai")
    for _ in range(5):
        await otp.verify("user@skolar.ai", "000000")
    # Locked: 429, not another guess.
    with pytest.raises(TooManyRequestsError):
        await otp.verify("user@skolar.ai", "000000")


# ---- register / login ----
async def test_register_then_login(auth_service):
    user = await auth_service.register(email="New@Skolar.ai", password="password123",
                                       full_name="New")
    assert user.email == "new@skolar.ai"  # normalized
    logged = await auth_service.authenticate(email="new@skolar.ai", password="password123")
    assert logged.id == user.id


async def test_duplicate_register_conflicts(auth_service):
    await auth_service.register(email="dup@skolar.ai", password="password123", full_name=None)
    with pytest.raises(ConflictError):
        await auth_service.register(email="dup@skolar.ai", password="password123", full_name=None)


async def test_login_wrong_password(auth_service):
    await auth_service.register(email="x@skolar.ai", password="password123", full_name=None)
    with pytest.raises(UnauthorizedError):
        await auth_service.authenticate(email="x@skolar.ai", password="wrong-password")


async def test_login_unknown_user_is_unauthorized_not_500(auth_service):
    with pytest.raises(UnauthorizedError):
        await auth_service.authenticate(email="ghost@skolar.ai", password="whatever123")


# ---- oauth ----
async def test_oauth_creates_user_on_first_login(auth_service, user_repo):
    user, access, refresh = await auth_service.oauth_login(
        provider="google", id_token="valid-google-token")
    assert user.email == "oauth@skolar.ai"
    assert user.auth_provider == "google"
    assert access and refresh


async def test_oauth_invalid_token_rejected(auth_service):
    with pytest.raises(UnauthorizedError):
        await auth_service.oauth_login(provider="google", id_token="forged")
