"""analytics-service configuration.

Analytics aggregates the other services over HTTP, forwarding the caller's token so
RLS + permissions stay enforced downstream. It does own a small database of its own
for Reports (templates, jobs, schedules, audit), so ``database_url`` is a real
setting — the default here is only a placeholder for deployments without it.
"""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class AnalyticsSettings(BaseServiceSettings):
    service_name: str = "analytics-service"
    service_port: int = 8009

    tenancy_service_url: str = "http://tenancy-service:8002"
    erp_service_url: str = "http://erp-service:8003"
    lms_service_url: str = "http://lms-service:8004"
    comm_service_url: str = "http://comm-service:8007"
    payment_service_url: str = "http://payment-service:8008"

    # No DB — override the required base field with a harmless default.
    database_url: str = "postgresql+asyncpg://unused:unused@localhost:5432/unused"

    # ---- Scheduled reports ----
    # The runner regenerates due schedules and mails the CSV to their recipients.
    # Leave SMTP blank and a run still generates the report and records the job;
    # it is marked "partial" (produced, not delivered) rather than silently
    # claiming to have sent mail.
    reports_scheduler_enabled: bool = True
    reports_scheduler_interval_seconds: int = 60
    # How long the token minted for a scheduled run stays valid.
    reports_scheduler_token_minutes: int = 10

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_from_name: str = "Skolar Reports"


@lru_cache
def get_settings() -> AnalyticsSettings:
    return AnalyticsSettings()  # type: ignore[call-arg]
