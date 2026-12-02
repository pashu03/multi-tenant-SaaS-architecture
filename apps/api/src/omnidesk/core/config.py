"""Typed application settings loaded from environment variables (and `.env` during development)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


def _default_data_dir() -> Path:
    here = Path(__file__).resolve()
    return (here.parents[5] / "data" / "storage") if len(here.parents) > 5 else Path("/app/data/storage")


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


_REPO_ROOT_DATA = _default_data_dir()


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
    # EMAIL_MODE is the single switch:
    #   mock -> every email is caught by the local Mailpit inbox (http://localhost:8025); nothing leaves the PC
    #   real -> emails are delivered to the recipient's actual inbox through the SMTP_* provider below
    email_mode: Literal["mock", "real"] = "mock"
    mock_smtp_host: str = "localhost"
    mock_smtp_port: int = 1025
    mock_inbox_url: str = "http://localhost:8025"
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: SecretStr | None = None
    smtp_starttls: bool = True   # port 587
    smtp_ssl: bool = False       # port 465 (implicit TLS); use instead of STARTTLS
    email_from: str = "OmniDesk AI <no-reply@omnidesk.local>"

    # ---- Social login ----------------------------------------------------
    google_client_id: str | None = None
    google_client_secret: SecretStr | None = None
    github_client_id: str | None = None
    github_client_secret: SecretStr | None = None

    # ---- App connections (Phase 3) ---------------------------------------
    # Google and GitHub connections reuse the social-login OAuth clients above.
    linkedin_client_id: str | None = None
    linkedin_client_secret: SecretStr | None = None
    connector_timeout_seconds: float = 20.0
    connector_max_result_bytes: int = 256 * 1024

    # ---- AI Assistant (Phase 4) ------------------------------------------
    # Any OpenAI-compatible Chat Completions API; the default is Google Gemini. One platform key serves
    # every workspace; usage is capped per plan (`ai_credits_monthly`, one credit = one model request).
    # Without a key the assistant shows "not switched on".
    ai_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai/"
    ai_api_key: SecretStr | None = None
    ai_model: str = "gemini-3.5-flash-lite"
    # Tried in order when the main model is overloaded (HTTP 5xx before any output).
    ai_fallback_models: Annotated[list[str], NoDecode] = Field(default_factory=list)
    ai_reasoning_effort: str | None = None  # e.g. low | medium | high; unset = the model's default
    ai_max_tokens: int | None = None
    ai_timeout_seconds: float = 120.0
    assistant_max_tool_rounds: int = 8
    assistant_max_tools: int = 100
    assistant_tool_result_chars: int = 20_000

    # ---- Knowledge Base (Phase 6) ------------------------------------------
    # Files are kept on local disk (STORAGE_DIR) behind a small interface; an S3-compatible store can
    # replace it without changing callers. Embeddings use the same OpenAI-compatible AI provider.
    storage_dir: str = str(_REPO_ROOT_DATA)
    knowledge_max_upload_mb: int = 20
    ai_embedding_model: str = "gemini-embedding-001"

    # ---- Billing (Phase 7) ---------------------------------------------------
    # Stripe test or live keys. Without STRIPE_SECRET_KEY billing is read-only (plans, usage) and paid plan
    # changes are unavailable. STRIPE_WEBHOOK_SECRET (whsec_...) comes from the Stripe dashboard or
    # `stripe listen`. Prices are created by `omnidesk stripe-sync`.
    stripe_secret_key: SecretStr | None = None
    stripe_webhook_secret: SecretStr | None = None
    stripe_api_base: str = "https://api.stripe.com"
    stripe_webhook_tolerance_seconds: int = 300

    # ---- Data retention (Phase 8) -------------------------------------------
    # Operational data is purged or minimised on a schedule; user content is never purged here.
    retention_enabled: bool = True
    retention_interval_minutes: int = 60
    retention_execution_payload_days: int = 30   # tool/step arguments and results cleared, log row kept
    retention_executions_days: int = 365
    retention_workflow_runs_days: int = 180
    retention_notifications_read_days: int = 90
    retention_notifications_days: int = 365
    retention_search_history_days: int = 180
    retention_audit_days: int = 730               # 0 keeps audit logs forever
    retention_sessions_days: int = 30
    retention_tokens_days: int = 7
    retention_billing_events_days: int = 400

    # ---- Observability (Phase 8) --------------------------------------------
    # /metrics (Prometheus). With METRICS_TOKEN set, scrapers must send `Authorization: Bearer <token>`;
    # without it /metrics is served only to loopback/private-network clients.
    metrics_enabled: bool = True
    metrics_token: SecretStr | None = None
    # OpenTelemetry tracing is on when an OTLP endpoint is set (e.g. http://localhost:4318).
    otel_exporter_otlp_endpoint: str | None = None
    otel_service_name: str = "omnidesk-api"
    otel_sample_ratio: float = 1.0

    # ---- Workflow Automation (Phase 5) -------------------------------------
    # The runner lives inside the API process (one `npm run dev` runs everything). Several API processes
    # are safe: runs are claimed with row locks and leases. Set false where a dedicated worker runs it.
    workflow_runner_enabled: bool = True
    workflow_runner_interval_seconds: float = 2.0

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

    @field_validator("cors_origins", "platform_admin_emails", "ai_fallback_models", mode="before")
    @classmethod
    def _csv(cls, value: object) -> object:
        return _split_csv(value)

    @field_validator("platform_admin_emails")
    @classmethod
    def _lower(cls, value: list[str]) -> list[str]:
        return [v.lower() for v in value]

    @field_validator("redis_url", "smtp_host", "google_client_id", "github_client_id", "linkedin_client_id",
                     "ai_reasoning_effort", "otel_exporter_otlp_endpoint", mode="before")
    @classmethod
    def _empty_to_none(cls, value: object) -> object:
        return None if value == "" else value

    @field_validator("smtp_password", "google_client_secret", "github_client_secret", "linkedin_client_secret",
                     "ai_api_key", "stripe_secret_key", "stripe_webhook_secret", "metrics_token", mode="before")
    @classmethod
    def _empty_secret_to_none(cls, value: object) -> object:
        return None if value == "" else value

    @model_validator(mode="after")
    def _check(self) -> Settings:
        if len(self.jwt_secret.get_secret_value()) < 32:
            raise ValueError("JWT_SECRET must be at least 32 characters")
        if self.email_mode == "real":
            missing = [name for name, value in (("SMTP_HOST", self.smtp_host), ("SMTP_USERNAME", self.smtp_username),
                                                ("SMTP_PASSWORD", self.smtp_password)) if not value]
            if missing:
                raise ValueError(f"EMAIL_MODE=real needs {', '.join(missing)} in .env "
                                 "(or set EMAIL_MODE=mock to keep using the local Mailpit inbox)")
            if self.smtp_ssl and self.smtp_starttls:
                raise ValueError("Set only one of SMTP_SSL (port 465) or SMTP_STARTTLS (port 587)")
        if self.app_env == "production":
            problems = []
            if not self.cookie_secure:
                problems.append("COOKIE_SECURE must be true")
            if self.mcp_allow_http or self.mcp_allow_private_networks:
                problems.append("MCP_ALLOW_HTTP and MCP_ALLOW_PRIVATE_NETWORKS must be false")
            if not self.app_base_url.startswith("https://"):
                problems.append("APP_BASE_URL must use https")
            if self.email_mode != "real":
                problems.append("EMAIL_MODE must be real")
            if problems:
                raise ValueError("Unsafe production configuration: " + "; ".join(problems))
        return self

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def stripe_enabled(self) -> bool:
        return bool(self.stripe_secret_key and self.stripe_webhook_secret)

    @property
    def google_enabled(self) -> bool:
        return bool(self.google_client_id and self.google_client_secret)

    @property
    def github_enabled(self) -> bool:
        return bool(self.github_client_id and self.github_client_secret)

    @property
    def assistant_enabled(self) -> bool:
        return self.ai_api_key is not None

    @property
    def linkedin_enabled(self) -> bool:
        return bool(self.linkedin_client_id and self.linkedin_client_secret)


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
