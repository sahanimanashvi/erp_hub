"""Base settings shared by all services.

Each service subclasses ``BaseServiceSettings`` and adds its own fields.
Values load from environment / .env with strict validation (12-factor).
"""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class BaseServiceSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore", case_sensitive=False
    )

    # Identity of this service (overridden per service).
    service_name: str = "skolar-service"
    service_port: int = 8000

    environment: Literal["development", "staging", "production"] = "development"
    log_level: str = "INFO"

    # Infrastructure
    database_url: str = Field(..., description="SQLAlchemy async DSN (asyncpg).")
    redis_url: str = "redis://redis:6379/0"

    # Security (JWT is shared across services so the gateway can verify tokens).
    jwt_secret_key: str = Field(..., min_length=16)
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 7

    # NoDecode stops pydantic-settings from JSON-parsing the env value; our
    # validator splits the plain comma-separated string instead.
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:3000"]
    )

    # Shared secret for trusted service-to-service calls (internal endpoints).
    internal_service_token: str = "dev-internal-token-change-me"

    # Event-bus broker. Read here rather than straight from os.environ so a
    # process started without exported shell vars (the pm2 workers) still picks
    # the values up from .env — otherwise it silently falls back to
    # localhost:1883 and every publish is dropped with no error.
    mqtt_broker_host: str = "localhost"
    mqtt_broker_port: int = 1883
    mqtt_user: str = ""
    mqtt_password: str = ""

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_csv(cls, v: object) -> object:
        if isinstance(v, str):
            return [o.strip() for o in v.split(",") if o.strip()]
        return v

    @property
    def is_production(self) -> bool:
        return self.environment == "production"


@lru_cache
def get_base_settings() -> BaseServiceSettings:
    return BaseServiceSettings()  # type: ignore[call-arg]
