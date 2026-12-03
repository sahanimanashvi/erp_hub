"""Sign-in surface hardening: OAuth account takeover, OTP brute force, open
self-registration, and cookie Secure flags.

Each test here failed against the code before the fix. Provider tokens are
signed with a throwaway RSA key and the provider's HTTP endpoints are faked at
``httpx.AsyncClient``, so the verifiers run for real and nothing touches the
network or a database.
"""

from __future__ import annotations

import asyncio
import time
import uuid

import httpx
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from jose import jwk, jwt
from jose.exceptions import JOSEError
from skolar_common.exceptions import (
    AppError,
    ForbiddenError,
    NotFoundError,
    TooManyRequestsError,
    UnauthorizedError,
)

from app.services import otp_service as otp_module
from app.services.auth_service import AuthService
from app.services.oauth_service import OAuthService, OAuthUserInfo
from app.services.otp_service import OtpService
from app.services.token_service import TokenService
from app.settings import AuthSettings, get_settings
from tests.conftest import FakeRedis, FakeRefreshRepo, FakeUserRepo

# --------------------------------------------------------------------------- #
# A fake identity provider
# --------------------------------------------------------------------------- #


def _rsa_pair() -> tuple[bytes, dict]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private_pem = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    public_pem = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    public_jwk = jwk.construct(public_pem, algorithm="RS256").to_dict()
    public_jwk.update({"kid": "k1", "use": "sig", "alg": "RS256"})
    if isinstance(public_jwk.get("n"), bytes):
        public_jwk["n"] = public_jwk["n"].decode()
        public_jwk["e"] = public_jwk["e"].decode()
    return private_pem, public_jwk


PROVIDER_KEY, PROVIDER_JWK = _rsa_pair()
ATTACKER_KEY, _ = _rsa_pair()  # signs with a key the provider never published

GOOGLE_CLIENT = "google-client-123.apps.googleusercontent.com"
MS_CLIENT = "6f1c9a52-0000-4000-8000-00000000c1d0"
TENANT = "11111111-2222-4333-8444-555555555555"
OTHER_TENANT = "99999999-8888-4777-8666-555555555555"


class _Resp:
    def __init__(self, status_code: int, body: dict) -> None:
        self.status_code = status_code
        self._body = body

    def json(self) -> dict:
        return self._body


class FakeProviderHTTP:
    """Stands in for httpx.AsyncClient: serves the providers' JWKS, and
    Google's tokeninfo (which checks signature + expiry and echoes claims)."""

    def __init__(self, *args, **kwargs) -> None:
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc) -> bool:
        return False

    async def get(self, url: str, params: dict | None = None):
        if url in ("https://www.googleapis.com/oauth2/v3/certs",
                   "https://login.microsoftonline.com/common/discovery/v2.0/keys"):
            return _Resp(200, {"keys": [PROVIDER_JWK]})
        if url == "https://oauth2.googleapis.com/tokeninfo":
            try:
                claims = jwt.decode(
                    (params or {}).get("id_token", ""), {"keys": [PROVIDER_JWK]},
                    algorithms=["RS256"],
                    options={"verify_aud": False, "verify_iss": False, "verify_at_hash": False},
                )
            except JOSEError:
                return _Resp(400, {"error": "invalid_token"})
            return _Resp(200, {k: (str(v).lower() if isinstance(v, bool) else v)
                               for k, v in claims.items()})
        raise AssertionError(f"unexpected outbound call to {url}")


class NoNetwork:
    def __init__(self, *args, **kwargs) -> None:
        raise AssertionError("no outbound call may be made for a disabled provider")


@pytest.fixture
def provider(monkeypatch):
    monkeypatch.setattr(httpx, "AsyncClient", FakeProviderHTTP)


def _sign(claims: dict, *, key: bytes = PROVIDER_KEY, kid: str = "k1") -> str:
    return jwt.encode(claims, key, algorithm="RS256", headers={"kid": kid})


def _google_claims(**over) -> dict:
    now = int(time.time())
    claims = {
        "iss": "https://accounts.google.com", "aud": GOOGLE_CLIENT, "sub": "1077",
        "email": "parent@gmail.com", "email_verified": True, "name": "A Parent",
        "iat": now, "exp": now + 600,
    }
    claims.update(over)
    return {k: v for k, v in claims.items() if v is not None}


def _ms_claims(**over) -> dict:
    now = int(time.time())
    tid = over.get("tid", TENANT)
    claims = {
        "iss": f"https://login.microsoftonline.com/{tid}/v2.0", "aud": MS_CLIENT,
        "tid": TENANT, "sub": "abc", "oid": str(uuid.uuid4()),
        "email": "teacher@school.edu", "xms_edov": True, "name": "A Teacher",
        "iat": now, "nbf": now, "exp": now + 600,
    }
    claims.update(over)
    return {k: v for k, v in claims.items() if v is not None}


def _settings(**over) -> AuthSettings:
    return get_settings().model_copy(update=over)


def _google_on() -> AuthSettings:
    return _settings(google_client_id=GOOGLE_CLIENT)


def _ms_on(tenants=(TENANT,)) -> AuthSettings:
    return _settings(microsoft_client_id=MS_CLIENT, microsoft_allowed_tenants=list(tenants))


# --------------------------------------------------------------------------- #
# 1. OAuth: the token itself
# --------------------------------------------------------------------------- #


async def test_google_verified_token_is_accepted(provider):
    info = await OAuthService(_google_on()).verify("google", _sign(_google_claims()))
    assert info.email == "parent@gmail.com"
    assert info.provider == "google" and info.email_verified


async def test_google_disabled_without_client_id_is_404(monkeypatch):
    # Before: `aud` was skipped when GOOGLE_CLIENT_ID was blank (the default),
    # so a token minted for ANY Google app was accepted.
    monkeypatch.setattr(httpx, "AsyncClient", FakeProviderHTTP)
    token = _sign(_google_claims(aud="someone-elses-app.apps.googleusercontent.com"))
    with pytest.raises(NotFoundError):
        await OAuthService(_settings(google_client_id="")).verify("google", token)


async def test_google_unverified_email_is_refused(provider):
    token = _sign(_google_claims(email_verified=False))
    with pytest.raises(UnauthorizedError):
        await OAuthService(_google_on()).verify("google", token)


async def test_google_wrong_issuer_is_refused(provider):
    token = _sign(_google_claims(iss="https://accounts.evil.example"))
    with pytest.raises(UnauthorizedError):
        await OAuthService(_google_on()).verify("google", token)


@pytest.mark.parametrize("claims", [
    _google_claims(aud="another-app.apps.googleusercontent.com"),
    _google_claims(exp=int(time.time()) - 3600),
])
async def test_google_wrong_audience_or_expired_is_refused(provider, claims):
    with pytest.raises(UnauthorizedError):
        await OAuthService(_google_on()).verify("google", _sign(claims))


async def test_google_token_signed_by_another_key_is_refused(provider):
    with pytest.raises(UnauthorizedError):
        await OAuthService(_google_on()).verify(
            "google", _sign(_google_claims(), key=ATTACKER_KEY))


async def test_microsoft_allowed_tenant_token_is_accepted(provider):
    token = _sign(_ms_claims(email="Teacher@School.edu"))
    info = await OAuthService(_ms_on()).verify("microsoft", token)
    assert info.email == "teacher@school.edu" and info.provider == "microsoft"


async def test_microsoft_disabled_without_client_id_is_404(monkeypatch):
    # Before: verify_aud was switched off when MICROSOFT_CLIENT_ID was blank.
    monkeypatch.setattr(httpx, "AsyncClient", FakeProviderHTTP)
    token = _sign(_ms_claims(aud="any-app-at-all"))
    with pytest.raises(NotFoundError):
        await OAuthService(_settings(microsoft_client_id="", microsoft_allowed_tenants=[TENANT])
                           ).verify("microsoft", token)


async def test_microsoft_token_from_a_tenant_not_on_the_allowlist_is_refused(provider):
    # nOAuth: an attacker's own tenant, whose admin can give a user any email.
    token = _sign(_ms_claims(tid=OTHER_TENANT, email="root@skolar.ai"))
    with pytest.raises(UnauthorizedError):
        await OAuthService(_ms_on()).verify("microsoft", token)


async def test_microsoft_with_an_empty_tenant_allowlist_refuses_everything(provider):
    with pytest.raises(UnauthorizedError):
        await OAuthService(_ms_on(tenants=())).verify("microsoft", _sign(_ms_claims()))


async def test_microsoft_issuer_must_match_the_tenant(provider):
    token = _sign(_ms_claims(iss=f"https://login.microsoftonline.com/{OTHER_TENANT}/v2.0"))
    with pytest.raises(UnauthorizedError):
        await OAuthService(_ms_on()).verify("microsoft", token)


async def test_microsoft_preferred_username_is_never_taken_as_the_email(provider):
    token = _sign(_ms_claims(email=None, preferred_username="root@skolar.ai"))
    with pytest.raises(UnauthorizedError):
        await OAuthService(_ms_on()).verify("microsoft", token)


async def test_microsoft_email_is_not_assumed_verified(provider):
    # Before: email_verified was hard-coded True for every Microsoft token.
    token = _sign(_ms_claims(xms_edov=None))
    with pytest.raises(UnauthorizedError):
        await OAuthService(_ms_on()).verify("microsoft", token)


@pytest.mark.parametrize("claims", [
    _ms_claims(aud="another-app"),
    _ms_claims(exp=int(time.time()) - 3600),
    _ms_claims(exp=None),  # no expiry at all: must not be accepted as eternal
])
async def test_microsoft_audience_and_expiry_are_enforced(provider, claims):
    with pytest.raises(UnauthorizedError):
        await OAuthService(_ms_on()).verify("microsoft", _sign(claims))


async def test_microsoft_token_signed_by_another_key_is_refused(provider):
    with pytest.raises(UnauthorizedError):
        await OAuthService(_ms_on()).verify("microsoft", _sign(_ms_claims(), key=ATTACKER_KEY))


async def test_unknown_provider_is_404(provider):
    with pytest.raises(NotFoundError):
        await OAuthService(_google_on()).verify("github", "x")


def test_oauth_route_is_404_when_no_provider_is_configured(monkeypatch, http):
    monkeypatch.setattr(httpx, "AsyncClient", NoNetwork)
    c, _users = http(raise_server_exceptions=False, real_oauth=True)
    for provider_name in ("google", "microsoft"):
        r = c.post(f"/api/auth/oauth/{provider_name}", json={"id_token": "eyJ.x.y"})
        assert r.status_code == 404, (provider_name, r.status_code, r.text)


# --------------------------------------------------------------------------- #
# 1. OAuth: which account a verified identity may enter
# --------------------------------------------------------------------------- #


def _oauth_service(users: FakeUserRepo, refresh: FakeRefreshRepo, redis: FakeRedis,
                   info: OAuthUserInfo) -> AuthService:
    settings = _settings(google_client_id=GOOGLE_CLIENT, microsoft_client_id=MS_CLIENT,
                         microsoft_allowed_tenants=[TENANT])

    async def verifier(_token: str) -> OAuthUserInfo:
        return info

    return AuthService(
        users=users, tokens=TokenService(settings, refresh, users), otp=OtpService(redis),
        oauth=OAuthService(settings, verifiers={"google": verifier, "microsoft": verifier}),
    )


def _google_identity(email: str) -> OAuthUserInfo:
    return OAuthUserInfo(email=email, full_name="X", provider="google", email_verified=True)


async def test_oauth_never_signs_into_the_super_admin(user_repo, refresh_repo, redis):
    await user_repo.create(email="root@skolar.ai", hashed_password="h", is_superadmin=True,
                           auth_provider="local")
    svc = _oauth_service(user_repo, refresh_repo, redis, _google_identity("root@skolar.ai"))
    with pytest.raises(ForbiddenError) as exc:
        await svc.oauth_login(provider="google", id_token="t")
    assert "super admin" in exc.value.message.lower()
    assert not refresh_repo.by_jti  # no session was minted


async def test_oauth_refuses_a_super_admin_even_if_created_by_that_provider(
        user_repo, refresh_repo, redis):
    await user_repo.create(email="ops@skolar.ai", is_superadmin=True, auth_provider="google")
    svc = _oauth_service(user_repo, refresh_repo, redis, _google_identity("ops@skolar.ai"))
    with pytest.raises(ForbiddenError):
        await svc.oauth_login(provider="google", id_token="t")


async def test_oauth_never_signs_into_a_password_account_by_email(user_repo, refresh_repo, redis):
    # Every provisioned school account is auth_provider="local".
    await user_repo.create(email="principal@school.edu", hashed_password="h",
                           auth_provider="local")
    svc = _oauth_service(user_repo, refresh_repo, redis,
                         _google_identity("principal@school.edu"))
    with pytest.raises(ForbiddenError) as exc:
        await svc.oauth_login(provider="google", id_token="t")
    assert "password" in exc.value.message.lower()
    assert not refresh_repo.by_jti


async def test_oauth_does_not_cross_providers(user_repo, refresh_repo, redis):
    await user_repo.create(email="t@school.edu", auth_provider="microsoft")
    svc = _oauth_service(user_repo, refresh_repo, redis, _google_identity("t@school.edu"))
    with pytest.raises(ForbiddenError):
        await svc.oauth_login(provider="google", id_token="t")


async def test_oauth_signs_into_an_account_that_provider_created(user_repo, refresh_repo, redis):
    existing = await user_repo.create(email="g@gmail.com", auth_provider="google")
    svc = _oauth_service(user_repo, refresh_repo, redis, _google_identity("g@gmail.com"))
    user, access, refresh = await svc.oauth_login(provider="google", id_token="t")
    assert user.id == existing.id and access and refresh


async def test_oauth_creates_a_new_account_for_a_new_email(user_repo, refresh_repo, redis):
    svc = _oauth_service(user_repo, refresh_repo, redis, _google_identity("new@gmail.com"))
    user, _, _ = await svc.oauth_login(provider="google", id_token="t")
    assert user.auth_provider == "google" and user.email == "new@gmail.com"


async def test_oauth_refuses_a_disabled_account(user_repo, refresh_repo, redis):
    await user_repo.create(email="off@gmail.com", auth_provider="google", is_active=False)
    svc = _oauth_service(user_repo, refresh_repo, redis, _google_identity("off@gmail.com"))
    with pytest.raises(UnauthorizedError):
        await svc.oauth_login(provider="google", id_token="t")


# --------------------------------------------------------------------------- #
# 2. OTP
# --------------------------------------------------------------------------- #


def _otp_auth(users, refresh, redis) -> AuthService:
    settings = get_settings()
    return AuthService(users=users, tokens=TokenService(settings, refresh, users),
                       otp=OtpService(redis), oauth=OAuthService(settings))


async def test_otp_failures_count_across_codes(redis):
    """A new code is not a new allowance of guesses.

    Before: issue() deleted the attempt counter, so 'request a code, guess five
    times' could repeat every 30 s forever."""
    otp = OtpService(redis)
    ident = "victim@school.edu"
    await otp.issue(ident)
    for _ in range(4):
        assert await otp.verify(ident, "000000") is False
    await redis.delete(f"otp:cooldown:{ident}")  # the 30 s resend cooldown has passed
    await otp.issue(ident)
    assert await otp.verify(ident, "000000") is False  # fifth wrong guess, across codes
    fresh = redis.store.get(f"otp:code:{ident}")
    # Locked now: even the right code is not looked at.
    with pytest.raises(TooManyRequestsError):
        await otp.verify(ident, fresh or "123456")


async def test_otp_lock_also_stops_new_codes(redis):
    otp = OtpService(redis)
    ident = "victim@school.edu"
    await otp.issue(ident)
    for _ in range(5):
        await otp.verify(ident, "000000")
    await redis.delete(f"otp:cooldown:{ident}")
    with pytest.raises(TooManyRequestsError):
        await otp.issue(ident)
    assert f"otp:code:{ident}" not in redis.store


async def test_otp_wrong_guesses_without_any_code_still_count(redis):
    otp = OtpService(redis)
    for _ in range(5):
        assert await otp.verify("nobody@school.edu", "123456") is False
    with pytest.raises(TooManyRequestsError):
        await otp.verify("nobody@school.edu", "123456")


async def test_otp_code_digits_are_never_logged(redis, monkeypatch):
    events: list[tuple] = []

    class _Log:
        def __getattr__(self, level):
            return lambda event, **kw: events.append((level, event, kw))

    monkeypatch.setattr(otp_module, "log", _Log())
    otp = OtpService(redis)
    await otp.issue("user@school.edu")  # an identifier with no digits of its own
    for _ in range(5):
        await otp.verify("user@school.edu", "000000")
    assert events, "issuing a code should still be logged"
    logged = repr(events)
    assert not any(ch.isdigit() for ch in logged), logged


async def test_otp_login_never_creates_an_account(user_repo, refresh_repo, redis):
    svc = _otp_auth(user_repo, refresh_repo, redis)
    await svc.otp.issue("stranger@school.edu")  # a code exists for the address
    code = redis.store["otp:code:stranger@school.edu"]
    with pytest.raises(UnauthorizedError):
        await svc.otp_login(identifier="stranger@school.edu", code=code)
    assert await user_repo.get_by_email("stranger@school.edu") is None


async def test_otp_login_refuses_the_super_admin(user_repo, refresh_repo, redis):
    await user_repo.create(email="root@skolar.ai", is_superadmin=True)
    svc = _otp_auth(user_repo, refresh_repo, redis)
    await svc.otp.issue("root@skolar.ai")
    code = redis.store["otp:code:root@skolar.ai"]
    with pytest.raises(UnauthorizedError):
        await svc.otp_login(identifier="root@skolar.ai", code=code)
    assert not refresh_repo.by_jti


async def test_otp_request_issues_no_code_to_unknown_or_super_admin(user_repo, refresh_repo,
                                                                    redis):
    await user_repo.create(email="root@skolar.ai", is_superadmin=True)
    await user_repo.create(email="teacher@school.edu")
    svc = _otp_auth(user_repo, refresh_repo, redis)
    await svc.otp_request(identifier="root@skolar.ai")
    await svc.otp_request(identifier="ghost@school.edu")
    await svc.otp_request(identifier="teacher@school.edu")
    await svc.otp_request(identifier="teacher@school.edu")  # cooldown: still no error
    codes = {k for k in redis.store if k.startswith("otp:code:")}
    assert codes == {"otp:code:teacher@school.edu"}


def test_otp_routes_are_404_unless_enabled(http):
    c, users = http()
    r = c.post("/api/auth/otp/request", json={"identifier": "someone@school.edu"})
    assert r.status_code == 404, r.text
    r = c.post("/api/auth/otp/verify", json={"identifier": "someone@school.edu",
                                             "code": "123456"})
    assert r.status_code == 404, r.text


def test_otp_routes_work_when_enabled(http):
    c, users = http(otp_enabled=True)
    asyncio.run(users.create(email="teacher@school.edu"))
    assert c.post("/api/auth/otp/request",
                  json={"identifier": "teacher@school.edu"}).status_code == 200


# --------------------------------------------------------------------------- #
# 3. Self-registration
# --------------------------------------------------------------------------- #


def test_register_is_404_unless_self_signup_is_allowed(http):
    c, users = http()
    r = c.post("/api/auth/register", json={"email": "principal@future-school.edu",
                                          "password": "password123", "full_name": "x"})
    assert r.status_code == 404, r.text
    assert asyncio.run(users.get_by_email("principal@future-school.edu")) is None


def test_register_works_when_self_signup_is_allowed(http):
    c, _ = http(allow_self_signup=True)
    r = c.post("/api/auth/register", json={"email": "u@school.edu",
                                          "password": "password123", "full_name": "x"})
    assert r.status_code == 201, r.text


def test_new_switches_read_from_the_environment(monkeypatch):
    for name in ("ALLOW_SELF_SIGNUP", "OTP_ENABLED", "COOKIE_SECURE",
                 "MICROSOFT_ALLOWED_TENANTS"):
        monkeypatch.delenv(name, raising=False)
    s = AuthSettings(_env_file=None)
    assert s.allow_self_signup is False and s.otp_enabled is False
    assert s.cookie_secure is None and s.microsoft_allowed_tenants == []

    monkeypatch.setenv("ALLOW_SELF_SIGNUP", "1")
    monkeypatch.setenv("OTP_ENABLED", "1")
    monkeypatch.setenv("COOKIE_SECURE", "0")
    monkeypatch.setenv("MICROSOFT_ALLOWED_TENANTS", f" {TENANT.upper()} , {OTHER_TENANT}")
    s = AuthSettings(_env_file=None)
    assert s.allow_self_signup is True and s.otp_enabled is True
    assert s.cookie_secure is False
    assert s.microsoft_allowed_tenants == [TENANT, OTHER_TENANT]

    monkeypatch.setenv("COOKIE_SECURE", "")
    assert AuthSettings(_env_file=None).cookie_secure is None


# --------------------------------------------------------------------------- #
# 5. Cookie Secure flag
# --------------------------------------------------------------------------- #


def _refresh_cookies(c: TestClient, users: FakeUserRepo, svc: AuthService,
                     headers: dict | None = None) -> list[str]:
    async def mint() -> str:
        user = await users.create(email=f"{uuid.uuid4().hex[:8]}@school.edu")
        return await svc.tokens.create_refresh_token(user)

    r = c.post("/api/auth/refresh", json={"refresh_token": asyncio.run(mint())},
               headers=headers or {})
    assert r.status_code == 200, r.text
    cookies = r.headers.get_list("set-cookie")
    assert len(cookies) == 2
    return cookies


def _all_secure(cookies: list[str]) -> bool:
    return all("secure" in [p.strip().lower() for p in c.split(";")] for c in cookies)


def _none_secure(cookies: list[str]) -> bool:
    return not any("secure" in [p.strip().lower() for p in c.split(";")] for c in cookies)


@pytest.mark.parametrize("environment", ["staging", "production"])
def test_cookies_are_secure_outside_development(http, environment):
    c, users = http(environment=environment)
    assert _all_secure(_refresh_cookies(c, users, c.svc))


def test_cookies_on_plain_http_in_development_are_not_secure(http):
    c, users = http()
    assert _none_secure(_refresh_cookies(c, users, c.svc))


def test_cookies_on_https_in_development_are_secure(http):
    c, users = http(base_url="https://testserver")
    assert _all_secure(_refresh_cookies(c, users, c.svc))


def test_forwarded_proto_is_honoured_from_our_own_proxy(http):
    c, users = http(client=("127.0.0.1", 50000))
    cookies = _refresh_cookies(c, users, c.svc, headers={"X-Forwarded-Proto": "https"})
    assert _all_secure(cookies)


def test_forwarded_proto_is_ignored_from_anyone_else(http):
    c, users = http(client=("203.0.113.9", 50000))
    cookies = _refresh_cookies(c, users, c.svc, headers={"X-Forwarded-Proto": "https"})
    assert _none_secure(cookies)


def test_cookie_secure_override_wins(http):
    c, users = http(environment="production", cookie_secure=False)
    assert _none_secure(_refresh_cookies(c, users, c.svc))
    c, users = http(cookie_secure=True)
    assert _all_secure(_refresh_cookies(c, users, c.svc))


# --------------------------------------------------------------------------- #
# HTTP fixture: the real app, fake repositories, chosen settings
# --------------------------------------------------------------------------- #


@pytest.fixture
def http():
    import app.main as main
    from app.api import deps

    made: list[TestClient] = []
    prev_state_redis = main.app.state.redis

    def make(*, raise_server_exceptions: bool = True, real_oauth: bool = False,
             base_url: str = "http://testserver", client=("testclient", 50000), **over):
        redis = FakeRedis()
        users, refresh = FakeUserRepo(), FakeRefreshRepo()
        settings = _settings(**over)
        oauth = OAuthService(settings) if real_oauth else OAuthService(settings, verifiers={
            "google": lambda t: _never(t)})
        svc = AuthService(users=users, tokens=TokenService(settings, refresh, users),
                          otp=OtpService(redis), oauth=oauth)

        async def _no_session():
            yield None

        main.app.dependency_overrides[deps.get_auth_service] = lambda: svc
        main.app.dependency_overrides[deps.get_redis] = lambda: redis
        main.app.dependency_overrides[deps.get_session] = _no_session
        main.app.dependency_overrides[get_settings] = lambda: settings
        main.app.state.redis = redis
        c = TestClient(main.app, base_url=base_url, client=client,
                       raise_server_exceptions=raise_server_exceptions)
        c.svc = svc  # type: ignore[attr-defined]
        made.append(c)
        return c, users

    yield make
    main.app.dependency_overrides.clear()
    main.app.state.redis = prev_state_redis


async def _never(_token: str) -> OAuthUserInfo:
    raise AppError("fake verifier must not be reached in this test")
