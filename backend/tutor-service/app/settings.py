"""tutor-service configuration."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class TutorSettings(BaseServiceSettings):
    service_name: str = "tutor-service"
    service_port: int = 8006


@lru_cache
def get_settings() -> TutorSettings:
    return TutorSettings()  # type: ignore[call-arg]
