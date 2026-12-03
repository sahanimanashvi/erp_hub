"""Base settings shared by all services.

Each service subclasses ``BaseServiceSettings`` and adds its own fields.
Values load from environment / .env with strict validation (12-factor).
"""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Any, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

# The development default for INTERNAL_SERVICE_TOKEN. Fine on a laptop; in
# production it is a published password for every internal endpoint.
DEV_INTERNAL_SERVICE_TOKEN = "dev-internal-token-change-me"
# .env.example marks every value that must be replaced with this prefix.
PLACEHOLDER_PREFIX = "CHANGE_ME"
# Shortest secret accepted in production (openssl rand -hex 32 gives 64).
MIN_PRODUCTION_SECRET_LENGTH = 32


class InsecureSettingsError(RuntimeError):
    """Production settings still carry a default or placeholder secret.

    Deliberately not a ValueError: pydantic would wrap that in a
    ValidationError whose text echoes every input value — the secrets this
    check exists to protect — into the startup log. The message names the
    offending settings only, never their values.
    """


def _placeholder_fields(values: dict[str, Any]) -> list[str]:
    """Names of settings whose value (or any string inside it) is still a
    ``CHANGE_ME…`` placeholder."""
    found: list[str] = []

    def is_placeholder(v: Any) -> bool:
        if isinstance(v, str):
            return v.strip().upper().startswith(PLACEHOLDER_PREFIX)
        if isinstance(v, (list, tuple, set, frozenset)):
            return any(is_placeholder(x) for x in v)
        if isinstance(v, dict):
            return any(is_placeholder(x) for x in v.values())
        get_secret = getattr(v, "get_secret_value", None)
        if callable(get_secret):
            return is_placeholder(get_secret())
        return False

    for name, value in values.items():
        if is_placeholder(value):
            found.append(name.upper())
    return found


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
    # The default only works outside production (see _refuse_weak_production_secrets).
    internal_service_token: str = DEV_INTERNAL_SERVICE_TOKEN

    # ENABLE_API_DOCS=1 serves /docs, /redoc and /openapi.json in production,
    # where they are otherwise off (a full map of every route, for anyone).
    # Outside production they are always on.
    enable_api_docs: bool = False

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

    @model_validator(mode="after")
    def _refuse_weak_production_secrets(self) -> BaseServiceSettings:
        """Refuse to start in production on a default or placeholder secret.

        INTERNAL_SERVICE_TOKEN fell back to a value written in this file, and
        JWT_SECRET_KEY accepted the .env.example placeholder (it is long
        enough for min_length=16). Either one lets an outsider mint a super
        admin token or call every internal endpoint. Development is untouched.
        """
        if self.environment != "production":
            return self
        problems: list[str] = []
        if self.internal_service_token == DEV_INTERNAL_SERVICE_TOKEN:
            problems.append("INTERNAL_SERVICE_TOKEN is the built-in development default")
        elif len(self.internal_service_token) < MIN_PRODUCTION_SECRET_LENGTH:
            problems.append(
                f"INTERNAL_SERVICE_TOKEN is shorter than {MIN_PRODUCTION_SECRET_LENGTH} characters"
            )
        if len(self.jwt_secret_key) < MIN_PRODUCTION_SECRET_LENGTH:
            problems.append(
                f"JWT_SECRET_KEY is shorter than {MIN_PRODUCTION_SECRET_LENGTH} characters"
            )
        placeholders = _placeholder_fields(dict(self))
        if placeholders:
            problems.append(
                f"still set to a {PLACEHOLDER_PREFIX} placeholder: " + ", ".join(placeholders)
            )
        if problems:
            raise InsecureSettingsError(
                f"Refusing to start {self.service_name} with ENVIRONMENT=production: "
                + "; ".join(problems)
                + ". Generate secrets with: openssl rand -hex 32"
            )
        return self

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def api_docs_enabled(self) -> bool:
        """Serve /docs, /redoc and /openapi.json? Not in production, unless
        ENABLE_API_DOCS=1."""
        return not self.is_production or self.enable_api_docs


@lru_cache
def get_base_settings() -> BaseServiceSettings:
    return BaseServiceSettings()  # type: ignore[call-arg]
