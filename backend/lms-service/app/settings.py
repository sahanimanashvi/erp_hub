"""lms-service configuration."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class LmsSettings(BaseServiceSettings):
    service_name: str = "lms-service"
    service_port: int = 8004


@lru_cache
def get_settings() -> LmsSettings:
    return LmsSettings()  # type: ignore[call-arg]
