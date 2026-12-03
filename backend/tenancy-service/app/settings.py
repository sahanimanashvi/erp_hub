"""tenancy-service configuration."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class TenancySettings(BaseServiceSettings):
    service_name: str = "tenancy-service"
    service_port: int = 8002

    # For service-to-service calls (e.g. resolve a user by email when inviting).
    auth_service_url: str = "http://auth-service:8001"

    # The shared secret this server and the central control plane both hold.
    # Empty = this server takes no orders from a control plane (/api/cell is
    # closed). See app/api/routes/cell.py.
    cell_secret: str = ""


@lru_cache
def get_settings() -> TenancySettings:
    return TenancySettings()  # type: ignore[call-arg]
