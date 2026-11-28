"""Typed application settings loaded from environment variables (and `.env` during development)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


def _env_files() -> tuple[str, ...]:
    """`.env` lookup for development: the monorepo root (apps/api/src/omnidesk/core -> root), then CWD.

    Containers have no repository layout and get configuration from real environment variables.
    """
    here = Path(__file__).resolve()
    files = [here.parents[5] / ".env"] if len(here.parents) > 5 else []
    files.append(Path.cwd() / ".env")
    return tuple(str(f) for f in files)


def _split_csv(value: object) -> object:
    if isinstance(value, str):
        return [item.strip() for item in value.split(",") if item.strip()]
    return value


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_env_files(),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # ---- Application ----------------------------------------------------
    app_env: Literal["development", "test", "production"] = "development"
    app_name: str = "OmniDesk AI"
    app_base_url: str = "http://localhost:3000"
    api_base_url: str = "http://localhost:3000"
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=list)
    registration_open: bool = True
    auth_require_email_verification: bool = True
    cookie_secure: bool = False
    platform_admin_emails: Annotated[list[str], NoDecode] = Field(default_factory=list)
    default_plan_key: str = "free"
    log_level: str = "INFO"

    # ---- Secrets ---------------------------------------------------------
    jwt_secret: SecretStr
    jwt_issuer: str = "omnidesk"
    jwt_audience: str = "omnidesk-api"
    secret_encryption_keys: SecretStr

    # ---- Token lifetimes (seconds) --------------------------------------
    access_token_ttl: int = 15 * 60
    refresh_token_ttl: int = 30 * 24 * 3600
    email_verification_ttl: int = 24 * 3600
    password_reset_ttl: int = 3600
    invitation_ttl: int = 7 * 24 * 3600
    oauth_state_ttl: int = 600

    # ---- Database --------------------------------------------------------
    database_url: str
    database_system_url: str
    db_app_role: str = "omnidesk_app"
    db_pool_size: int = 10
    db_max_overflow: int = 10
    db_use_null_pool: bool = False  # workers create one event loop per task; pooling across loops is unsafe

    # ---- Redis -----------------------------------------------------------
    redis_url: str | None = None

    # ---- Email -----------------------------------------------------------
    smtp_host: str | None = None
    smtp_port: int = 1025
    smtp_username: str | None = None
    smtp_password: SecretStr | None = None
    smtp_starttls: bool = False
    email_from: str = "OmniDesk AI <no-reply@omnidesk.local>"

    # ---- Social login ----------------------------------------------------
    google_client_id: str | None = None
    google_client_secret: SecretStr | None = None
    github_client_id: str | None = None
    github_client_secret: SecretStr | None = None

    # ---- MCP Gateway -----------------------------------------------------
    mcp_allow_http: bool = False
    mcp_allow_private_networks: bool = False
    mcp_default_timeout_seconds: int = 30
    mcp_max_timeout_seconds: int = 120
    mcp_max_result_bytes: int = 256 * 1024
    mcp_max_tools_per_server: int = 500
    mcp_execution_rate_per_minute: int = 60
    mcp_max_concurrent_executions: int = 5
    mcp_circuit_failure_threshold: int = 5
    mcp_circuit_open_seconds: int = 60
    mcp_health_check_interval_seconds: int = 300

    # ---- Rate limits (per window) ---------------------------------------
    auth_rate_limit_per_minute: int = 10

    @field_validator("cors_origins", "platform_admin_emails", mode="before")
    @classmethod
    def _csv(cls, value: object) -> object:
        return _split_csv(value)

    @field_validator("platform_admin_emails")
    @classmethod
    def _lower(cls, value: list[str]) -> list[str]:
        return [v.lower() for v in value]

    @field_validator("redis_url", "smtp_host", "google_client_id", "github_client_id", mode="before")
    @classmethod
    def _empty_to_none(cls, value: object) -> object:
        return None if value == "" else value

    @field_validator("smtp_password", "google_client_secret", "github_client_secret", mode="before")
    @classmethod
    def _empty_secret_to_none(cls, value: object) -> object:
        return None if value == "" else value

    @model_validator(mode="after")
    def _check(self) -> Settings:
        if len(self.jwt_secret.get_secret_value()) < 32:
            raise ValueError("JWT_SECRET must be at least 32 characters")
        if self.app_env == "production":
            problems = []
            if not self.cookie_secure:
                problems.append("COOKIE_SECURE must be true")
            if self.mcp_allow_http or self.mcp_allow_private_networks:
                problems.append("MCP_ALLOW_HTTP and MCP_ALLOW_PRIVATE_NETWORKS must be false")
            if not self.app_base_url.startswith("https://"):
                problems.append("APP_BASE_URL must use https")
            if problems:
                raise ValueError("Unsafe production configuration: " + "; ".join(problems))
        return self

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def google_enabled(self) -> bool:
        return bool(self.google_client_id and self.google_client_secret)

    @property
    def github_enabled(self) -> bool:
        return bool(self.github_client_id and self.github_client_secret)


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
