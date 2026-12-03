"""tablet-service configuration."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class TabletSettings(BaseServiceSettings):
    service_name: str = "tablet-service"
    service_port: int = 8011
    # A tablet that checked in within this many minutes shows as online.
    online_minutes: int = 15


@lru_cache
def get_settings() -> TabletSettings:
    return TabletSettings()  # type: ignore[call-arg]
