"""Authenticator codes (app/services/two_factor.py) and who is held to them."""

from __future__ import annotations

import base64
import uuid
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from skolar_common.exceptions import UnauthorizedError
from skolar_common.security import create_token

from app.services import two_factor
from app.services.auth_service import AuthService

# RFC 6238 appendix B, SHA-1: the secret is the ASCII "12345678901234567890".
RFC_SECRET = base64.b32encode(b"12345678901234567890").decode()
RFC_VECTORS = [  # (unix time, 8-digit code); the app shows the last 6 digits
    (59, "94287082"), (1111111109, "07081804"), (1111111111, "14050471"),
    (1234567890, "89005924"), (2000000000, "69279037"), (20000000000, "65353130"),
]
SETTINGS = SimpleNamespace(jwt_secret_key="k" * 48, jwt_algorithm="HS256")


@pytest.mark.parametrize(("t", "code8"), RFC_VECTORS)
def test_codes_match_rfc_6238(t, code8):
    assert two_factor.code_at(RFC_SECRET, t // 30) == code8[-6:]


def test_a_code_from_the_neighbouring_step_is_accepted_once():
    secret = two_factor.new_secret()
    now = 1_800_000_000.0
    step = int(now // 30)
    previous = two_factor.code_at(secret, step - 1)
    assert two_factor.matching_step(secret, previous, after=None, now=now) == step - 1
    # The same code again, or any older one, is refused.
    assert two_factor.matching_step(secret, previous, after=step - 1, now=now) is None
    # Two steps away is too far.
    assert two_factor.matching_step(secret, two_factor.code_at(secret, step - 2),
                                    after=None, now=now) is None


def test_codes_must_be_six_digits():
    secret = two_factor.new_secret()
    assert two_factor.matching_step(secret, "", after=None) is None
    assert two_factor.matching_step(secret, "12345", after=None) is None
    # Spaces the user typed are fine.
    code = two_factor.code_at(secret, int(1_800_000_000 // 30))
    assert two_factor.matching_step(secret, f"{code[:3]} {code[3:]}", after=None,
                                    now=1_800_000_000) is not None


def test_the_stored_secret_is_encrypted_and_needs_the_key():
    secret = two_factor.new_secret()
    sealed = two_factor.seal(secret, "a" * 48)
    assert secret not in sealed
    assert two_factor.unseal(sealed, "a" * 48) == secret
    assert two_factor.unseal(sealed, "b" * 48) is None
    assert two_factor.unseal(None, "a" * 48) is None


def test_the_qr_address_names_the_account_and_issuer():
    uri = two_factor.otpauth_uri("ABCDEF", "ops@skolarbot.com")
    assert uri.startswith("otpauth://totp/Skolar:ops@skolarbot.com?")
    assert "secret=ABCDEF" in uri and "issuer=Skolar" in uri and "period=30" in uri


def _user(*, superadmin=False, on=False):
    return SimpleNamespace(
        id=uuid.uuid4(), email="x@example.com", is_superadmin=superadmin,
        totp_enabled_at=datetime.now(UTC) if on else None,
    )


def test_who_needs_a_code():
    assert two_factor.needed(_user(superadmin=True), require_admin=True)
    assert not two_factor.needed(_user(superadmin=True), require_admin=False)
    assert not two_factor.needed(_user(), require_admin=True)
    # Switched on is switched on, whatever the setting.
    assert two_factor.needed(_user(on=True), require_admin=False)


def test_a_challenge_carries_the_school_address_and_nothing_else_reads_it():
    user = _user(superadmin=True)
    token = two_factor.challenge(user, SETTINGS, {"bnd": "s1", "site": "green-valley"})
    claims = two_factor.read_challenge(token, SETTINGS)
    assert claims["sub"] == str(user.id) and claims["setup"] is True
    assert two_factor.binding_of(claims) == {"bnd": "s1", "site": "green-valley"}
    # An access token is not a challenge, and a challenge is not an access token.
    access = create_token(subject="u", secret=SETTINGS.jwt_secret_key, algorithm="HS256",
                          expires_delta=two_factor.CHALLENGE_TTL, token_type="access")
    with pytest.raises(UnauthorizedError):
        two_factor.read_challenge(access, SETTINGS)
    from skolar_common.auth import principal_from_claims
    with pytest.raises(UnauthorizedError):
        principal_from_claims(claims)
    with pytest.raises(UnauthorizedError):
        two_factor.read_challenge("not-a-token", SETTINGS)


class _Tokens:
    def create_access_token(self, user, *, extra=None):
        return "access"

    async def create_refresh_token(self, user, *, extra=None):
        return "refresh"


async def test_no_session_for_an_admin_without_the_code():
    svc = AuthService(users=None, tokens=_Tokens(), otp=None, oauth=None, require_admin_2fa=True)
    with pytest.raises(UnauthorizedError):
        await svc.issue_pair(_user(superadmin=True))
    with pytest.raises(UnauthorizedError):
        await svc.issue_pair(_user(on=True))
    assert await svc.issue_pair(_user(superadmin=True), second_factor=True) == ("access", "refresh")
    # Everyone else signs in as before.
    assert await svc.issue_pair(_user()) == ("access", "refresh")
