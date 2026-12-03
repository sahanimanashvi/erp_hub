"""comm-service configuration."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class CommSettings(BaseServiceSettings):
    service_name: str = "comm-service"
    service_port: int = 8007
    # Adding a blog writer provisions their login in auth-service.
    auth_service_url: str = "http://auth-service:8001"


@lru_cache
def get_settings() -> CommSettings:
    return CommSettings()  # type: ignore[call-arg]
