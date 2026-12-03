"""comm-service configuration."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class CommSettings(BaseServiceSettings):
    service_name: str = "comm-service"
    service_port: int = 8007


@lru_cache
def get_settings() -> CommSettings:
    return CommSettings()  # type: ignore[call-arg]
