"""Pydantic contracts for auth-service. Validation lives here (never in routes)."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, EmailStr, Field


# ---- Requests ----
class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str | None = Field(default=None, max_length=255)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class LoginByIdRequest(BaseModel):
    """Sign in with a school code plus an admission / employee number.

    The school code is required, not a convenience: ``admission_no`` is unique
    only *within* a school (uq_student_school_admno) and ``employee_no`` is
    likewise school-scoped, so an ID on its own does not identify a person on a
    multi-tenant platform. The code is the school's globally unique slug.
    """

    school_code: str = Field(min_length=1, max_length=120)
    user_id: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


class RefreshRequest(BaseModel):
    # Optional in body; the refresh token is normally read from the httpOnly cookie.
    refresh_token: str | None = None


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class OtpRequest(BaseModel):
    identifier: EmailStr  # email channel for Module 2 (SMS wired in Communication module)


class OtpVerifyRequest(BaseModel):
    identifier: EmailStr
    code: str = Field(min_length=4, max_length=8)


class OAuthLoginRequest(BaseModel):
    # Client obtains the provider ID token, we verify it server-side.
    id_token: str = Field(min_length=1)


# ---- Responses ----
class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int  # access-token lifetime in seconds


class TwoFactorChallenge(BaseModel):
    """A right password for an account that also needs an authenticator code.

    No session yet: send ``challenge`` with the code to /api/auth/login/2fa.
    ``setup``: the account has no authenticator yet; /api/auth/2fa/setup makes one.
    """

    mfa_required: bool = True
    challenge: str
    setup: bool
    expires_in: int


class TwoFactorLogin(BaseModel):
    challenge: str = Field(min_length=1, max_length=4096)
    code: str = Field(min_length=6, max_length=12)


class TwoFactorSetupRequest(BaseModel):
    challenge: str = Field(min_length=1, max_length=4096)


class TwoFactorSetupOut(BaseModel):
    """The new secret, and the otpauth:// address its QR code shows."""

    secret: str
    otpauth_uri: str
    account: str
    issuer: str


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: EmailStr
    full_name: str | None
    is_active: bool
    is_verified: bool
    is_superadmin: bool
    auth_provider: str


class MessageOut(BaseModel):
    message: str
