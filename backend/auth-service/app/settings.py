"""auth-service configuration — extends the shared base settings."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class AuthSettings(BaseServiceSettings):
    service_name: str = "auth-service"
    service_port: int = 8001

    # OAuth (used from Module 2 onward)
    google_client_id: str = ""
    google_client_secret: str = ""
    microsoft_client_id: str = ""
    microsoft_client_secret: str = ""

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

    def reset_page_url(self) -> str:
        return (self.password_reset_url or f"https://{self.portal_domain}/reset-password").rstrip("/")



@lru_cache
def get_settings() -> AuthSettings:
    return AuthSettings()  # type: ignore[call-arg]
