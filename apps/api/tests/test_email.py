"""EMAIL_MODE switch: mock -> local Mailpit, real -> configured SMTP provider."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from omnidesk.core.config import Settings
from omnidesk.core.email import Email, build_email_sender

BASE: dict[str, Any] = {
    "jwt_secret": "x" * 40, "secret_encryption_keys": "k1:" + "A" * 43 + "=",
    "database_url": "postgresql+asyncpg://a:b@h/d", "database_system_url": "postgresql+asyncpg://a:b@h/d",
    "smtp_host": "smtp.gmail.com", "smtp_port": 587, "smtp_username": None, "smtp_password": None,
}


def _settings(**overrides: Any) -> Settings:
    return Settings(_env_file=None, **{**BASE, **overrides})  # type: ignore[call-arg]


def test_mock_mode_uses_local_mailpit() -> None:
    sender = build_email_sender(_settings(email_mode="mock", mock_smtp_host="mailpit", mock_smtp_port=1025))
    assert (sender.config.host, sender.config.port, sender.config.username) == ("mailpit", 1025, None)
    assert not sender.config.starttls and not sender.config.ssl


def test_real_mode_uses_provider_with_tls_and_login() -> None:
    sender = build_email_sender(_settings(email_mode="real", smtp_username="me@gmail.com",
                                          smtp_password="app-password-1234"))
    c = sender.config
    assert (c.host, c.port, c.username, c.password) == ("smtp.gmail.com", 587, "me@gmail.com", "app-password-1234")
    assert c.starttls and not c.ssl


def test_real_mode_without_credentials_fails_loudly() -> None:
    with pytest.raises(ValidationError, match="EMAIL_MODE=real needs SMTP_USERNAME, SMTP_PASSWORD"):
        _settings(email_mode="real")
    with pytest.raises(ValidationError, match="only one of SMTP_SSL"):
        _settings(email_mode="real", smtp_username="u", smtp_password="p", smtp_ssl=True, smtp_starttls=True)


def test_production_requires_real_email() -> None:
    with pytest.raises(ValidationError, match="EMAIL_MODE must be real"):
        _settings(app_env="production", cookie_secure=True, app_base_url="https://app.example.com")


def test_message_headers_use_sender_domain() -> None:
    sender = build_email_sender(_settings(email_from="OmniDesk <hello@acme.io>"))
    msg = sender._message(Email(to="user@example.com", subject="Hi", text="t", html="<p>t</p>"))
    assert msg["To"] == "user@example.com" and msg["From"] == "OmniDesk <hello@acme.io>"
    assert msg["Message-ID"].endswith("@acme.io>") and msg["Date"]


async def test_meta_reports_email_mode(new_client: Any) -> None:
    features = (await new_client().get("/api/v1/meta")).json()["features"]
    assert features["email_delivery"] == "mock" and features["mock_inbox_url"] == "http://localhost:8025"
