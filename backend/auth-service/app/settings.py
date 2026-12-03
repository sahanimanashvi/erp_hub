"""auth-service configuration — extends the shared base settings."""

from functools import lru_cache
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import NoDecode
from skolar_common.config import BaseServiceSettings


class AuthSettings(BaseServiceSettings):
    service_name: str = "auth-service"
    service_port: int = 8001

    # OAuth. A provider whose client id is blank is switched off: its route
    # answers 404 and no token is ever checked against an empty audience.
    google_client_id: str = ""
    google_client_secret: str = ""
    microsoft_client_id: str = ""
    microsoft_client_secret: str = ""
    # MICROSOFT_ALLOWED_TENANTS: comma-separated Entra ID tenant ids (GUIDs)
    # whose accounts may sign in. Empty refuses every Microsoft token: without
    # it, any tenant in the world (including one an attacker creates and fills
    # with whatever email addresses they like) would be trusted.
    microsoft_allowed_tenants: Annotated[list[str], NoDecode] = Field(default_factory=list)

    # Sign-in paths no client uses today, off unless deliberately switched on.
    # ALLOW_SELF_SIGNUP=1 opens POST /api/auth/register (it verifies no email,
    # so anyone could claim an address before its owner arrives).
    allow_self_signup: bool = False
    # OTP_ENABLED=1 opens /api/auth/otp/*.
    otp_enabled: bool = False

    # COOKIE_SECURE forces the Secure flag on auth cookies on (1) or off (0).
    # Unset: Secure everywhere except development, and in development whenever
    # the request itself came over https. See app/api/cookies.py.
    cookie_secure: bool | None = None

    # SMTP / outbound email (credential + notification emails).
    # Gmail: smtp_host=smtp.gmail.com, smtp_port=587, smtp_user=<addr>@gmail.com,
    # smtp_password=<16-char Google App Password>. Leave blank to disable sending
    # (provisioning still succeeds; the email is skipped and logged).
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_from_name: str = "Skolar"

    # Where a forgot-password mail's link opens (the website's /reset-password).
    # Blank: https://<PORTAL_DOMAIN>/reset-password, the central website.
    password_reset_url: str = ""
    portal_domain: str = "skolarbot.com"

    @field_validator("microsoft_allowed_tenants", mode="before")
    @classmethod
    def _split_tenants(cls, v: object) -> object:
        if isinstance(v, str):
            return [t.strip().lower() for t in v.split(",") if t.strip()]
        if isinstance(v, (list, tuple)):
            return [str(t).strip().lower() for t in v if str(t).strip()]
        return v

    @field_validator("cookie_secure", mode="before")
    @classmethod
    def _blank_is_unset(cls, v: object) -> object:
        # COOKIE_SECURE= (present but empty) means "not overridden", not an error.
        if isinstance(v, str) and not v.strip():
            return None
        return v

    def reset_page_url(self) -> str:
        return (self.password_reset_url or f"https://{self.portal_domain}/reset-password").rstrip("/")



@lru_cache
def get_settings() -> AuthSettings:
    return AuthSettings()  # type: ignore[call-arg]
