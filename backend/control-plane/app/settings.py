"""control-plane configuration."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class ControlPlaneSettings(BaseServiceSettings):
    service_name: str = "control-plane"
    service_port: int = 8010

    # Encrypts the provider API keys and cell secrets held in this database.
    # Empty = derived from JWT_SECRET_KEY, which works but ties the two
    # together: rotating the JWT secret would then make stored keys unreadable.
    cp_secret_key: str = ""

    # This server as a school server of its own. The central VM also hosts
    # schools (it is the whole of today's single-server deployment), so it is
    # registered as the first cell, "primary", reached over loopback.
    # CELL_SECRET is the same value tenancy-service's /api/cell checks.
    cell_secret: str = ""
    self_api_url: str = "http://127.0.0.1:8000"
    self_deployment_code: str = "primary"
    # Portal addresses for the primary cell: <sub>.<domain>.
    portal_domain: str = "skolarbot.com"
    # How OTHER school servers reach this one (its public API base, e.g.
    # https://admin.skolarbot.com). Printed into a new server's .env.
    central_url: str = ""

    # Provider keys, used when none has been set from the super admin console.
    openai_api_key: str = ""
    gemini_api_key: str = ""
    anthropic_api_key: str = ""
    # Sarvam text-to-speech — the tutor's voice. Used for the "voice" feature
    # when no model is routed to it in the console: bulbul:v3 with its own
    # default speaker.
    sarvam_api_key: str = ""
    sarvam_model: str = "bulbul:v3"

    # How long one forwarded AI call may take. Marking a photographed page is
    # the slowest thing the platform asks for.
    gateway_timeout_seconds: float = 180.0
    # How long the control plane waits on a school server before calling it
    # unreachable.
    cell_timeout_seconds: float = 20.0


@lru_cache
def get_settings() -> ControlPlaneSettings:
    return ControlPlaneSettings()  # type: ignore[call-arg]
