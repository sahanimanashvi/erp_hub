"""gateway configuration — knows where downstream services live."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class GatewaySettings(BaseServiceSettings):
    service_name: str = "gateway"
    service_port: int = 8000

    auth_service_url: str = "http://auth-service:8001"
    tenancy_service_url: str = "http://tenancy-service:8002"
    erp_service_url: str = "http://erp-service:8003"
    lms_service_url: str = "http://lms-service:8004"
    ai_service_url: str = "http://ai-service:8005"
    tutor_service_url: str = "http://tutor-service:8006"
    comm_service_url: str = "http://comm-service:8007"
    payment_service_url: str = "http://payment-service:8008"
    analytics_service_url: str = "http://analytics-service:8009"

    # Gateway is stateless — it doesn't own a DB. Override the required base field
    # with a harmless default so settings validation passes without a DB.
    database_url: str = "postgresql+asyncpg://unused:unused@localhost:5432/unused"


@lru_cache
def get_settings() -> GatewaySettings:
    return GatewaySettings()  # type: ignore[call-arg]
