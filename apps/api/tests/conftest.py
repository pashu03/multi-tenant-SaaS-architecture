"""Test fixtures. Requires the local PostgreSQL from docker compose (database `<POSTGRES_DB>_test`).

The API under test connects as the least-privilege runtime role, so every test exercises the real
row-level security policies.
"""

from __future__ import annotations

import asyncio
import os
import re
import subprocess
import sys
import tempfile
import threading
from collections.abc import AsyncIterator, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import openai
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from omnidesk.api.state import Services, build_services
from omnidesk.assistant.llm import LlmClient
from omnidesk.core.config import Settings
from omnidesk.core.email import CapturingEmailSender
from omnidesk.core.net import EgressPolicy
from omnidesk.core.ratelimit import MemoryLimiter
from omnidesk.main import create_app
from tests import mcp_servers
from tests.fake_llm import FakeLlm
from tests.fake_providers import FakeProviders

API_DIR = Path(__file__).resolve().parents[1]
PASSWORD = "Correct-Horse-42"


def _test_url(url: str) -> str:
    return re.sub(r"/([^/?]+)(\?|$)", lambda m: f"/{m.group(1)}_test{m.group(2)}", url, count=1) \
        if not url.rstrip("/").endswith("_test") else url


@pytest.fixture(scope="session")
def settings() -> Settings:
    base = Settings(email_mode="mock")  # type: ignore[call-arg]  # reads repo .env for DB credentials only
    return Settings(  # type: ignore[call-arg]
        app_env="test",
        database_url=os.environ.get("TEST_DATABASE_URL") or _test_url(base.database_url),
        database_system_url=os.environ.get("TEST_DATABASE_SYSTEM_URL") or _test_url(base.database_system_url),
        db_app_role=base.db_app_role,
        redis_url=None,
        smtp_host=None,
        email_mode="mock",  # tests never send real email, whatever .env says
        storage_dir=tempfile.mkdtemp(prefix="omnidesk-test-storage-"),
        jwt_secret="test-secret-" + "x" * 40,
        secret_encryption_keys="k1:" + "A" * 43 + "=",
        app_base_url="http://localhost:3000",
        api_base_url="http://localhost:3000",
        auth_require_email_verification=True,
        registration_open=True,
        cookie_secure=False,
        platform_admin_emails=[],
        google_client_id=None,
        github_client_id=None,
        # Never the real provider: tests talk to tests/fake_llm.py only.
        ai_api_key=None,
        ai_base_url="http://fake-llm.test/v1beta/openai/",
        ai_model="gemini-test-model",
        ai_fallback_models=["gemini-test-fallback"],
        mcp_allow_http=True,
        mcp_allow_private_networks=True,
        mcp_circuit_failure_threshold=3,
        auth_rate_limit_per_minute=1000,
        db_pool_size=5,
    )


@pytest.fixture(scope="session")
def migrated(settings: Settings) -> None:
    async_url = settings.database_system_url

    async def reset() -> None:
        engine = create_async_engine(async_url)
        async with engine.begin() as conn:
            await conn.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
            await conn.execute(text("CREATE SCHEMA public"))
            await conn.execute(text(f'GRANT USAGE ON SCHEMA public TO "{settings.db_app_role}"'))
        await engine.dispose()

    # Run in a separate thread so it never interferes with pytest-asyncio's session event loop.
    worker = threading.Thread(target=lambda: asyncio.run(reset()))
    worker.start()
    worker.join()
    env = {**os.environ, "MIGRATION_DATABASE_URL": async_url, "DB_APP_ROLE": settings.db_app_role}
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=API_DIR, env=env, check=True)


TABLES_TO_TRUNCATE = ("billing_events", "support_access_grants", "workspace_domains", "sso_connections",
                      "notifications", "tasks", "calendar_events", "memories", "member_preferences",
                      "ai_usage_events", "search_history", "knowledge_chunks", "knowledge_documents",
                      "workflow_run_steps", "workflow_runs", "workflow_versions", "workflows",
                      "assistant_messages", "assistant_conversations", "mcp_executions", "mcp_tools",
                      "app_connections", "mcp_servers", "secrets", "subscriptions", "invitations", "audit_logs",
                      "workspace_members", "workspaces", "oauth_accounts", "email_tokens", "user_sessions",
                      "users")


@pytest.fixture(scope="session")
def fake_providers() -> FakeProviders:
    fakes = FakeProviders()
    fakes.install_defaults()
    return fakes


@pytest.fixture(scope="session")
def fake_llm() -> FakeLlm:
    return FakeLlm()


@pytest.fixture(scope="session")
async def services(settings: Settings, migrated: None, fake_providers: FakeProviders,
                   fake_llm: FakeLlm) -> AsyncIterator[Services]:
    llm_client = openai.AsyncOpenAI(
        api_key="test-key", base_url="http://fake-llm.test/v1beta/openai/", max_retries=0,
        http_client=openai.DefaultAsyncHttpxClient(transport=fake_llm.transport()))
    svc = build_services(settings, email=CapturingEmailSender(), limiter=MemoryLimiter(),
                         egress=EgressPolicy(allow_http=True, allow_private_networks=True),
                         connector_http=httpx.AsyncClient(transport=fake_providers.transport()),
                         llm=LlmClient(settings, client=llm_client))
    yield svc
    await svc.close()


@pytest.fixture(autouse=True)
async def _clean(request: pytest.FixtureRequest) -> AsyncIterator[None]:
    yield
    if "services" not in request.fixturenames:
        return
    svc: Services = request.getfixturevalue("services")
    async with svc.db.system_session() as s:
        await s.execute(text(f"TRUNCATE {', '.join(TABLES_TO_TRUNCATE)} CASCADE"))
    assert isinstance(svc.email, CapturingEmailSender)
    svc.email.outbox.clear()
    assert isinstance(svc.limiter, MemoryLimiter)
    svc.limiter.reset()


@pytest.fixture(scope="session")
async def app(settings: Settings, services: Services) -> AsyncIterator[Any]:
    application = create_app(settings, services)
    async with application.router.lifespan_context(application):
        yield application


@dataclass
class ApiUser:
    client: httpx.AsyncClient
    email: str
    data: dict[str, Any] = field(default_factory=dict)
    workspace_id: str = ""

    @property
    def id(self) -> str:
        return str(self.data["id"])

    def _headers(self) -> dict[str, str]:
        token = self.client.cookies.get("od_csrf")
        return {"X-CSRF-Token": token} if token else {}

    async def get(self, url: str, **kw: Any) -> httpx.Response:
        return await self.client.get(url, **kw)

    async def post(self, url: str, json: Any = None, **kw: Any) -> httpx.Response:
        return await self.client.post(url, json=json, headers=self._headers(), **kw)

    async def patch(self, url: str, json: Any = None, **kw: Any) -> httpx.Response:
        return await self.client.patch(url, json=json, headers=self._headers(), **kw)

    async def delete(self, url: str, json: Any = None, **kw: Any) -> httpx.Response:
        return await self.client.request("DELETE", url, json=json, headers=self._headers(), **kw)

    def ws(self, path: str = "") -> str:
        return f"/api/v1/workspaces/{self.workspace_id}{path}"


def token_from(email_text: str, path: str) -> str:
    match = re.search(rf"https?://\S+{re.escape(path)}\S*", email_text)
    assert match, f"no {path} link in email"
    url = urlparse(match.group(0))
    if path == "/invite/":
        return url.path.rsplit("/", 1)[1]
    return parse_qs(url.query)["token"][0]


@pytest.fixture
def new_client(app: Any) -> Iterator[Any]:
    clients: list[httpx.AsyncClient] = []

    def make() -> httpx.AsyncClient:
        c = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver")
        clients.append(c)
        return c

    yield make


@pytest.fixture
def make_user(new_client: Any, services: Services) -> Any:
    counter = {"n": 0}

    async def make(email: str | None = None, full_name: str = "Test User") -> ApiUser:
        counter["n"] += 1
        email = email or f"user{counter['n']}@example.com"
        client = new_client()
        r = await client.post("/api/v1/auth/register", json={"email": email, "password": PASSWORD,
                                                              "full_name": full_name})
        assert r.status_code == 201, r.text
        assert isinstance(services.email, CapturingEmailSender)
        mail = next(m for m in reversed(services.email.outbox) if m.to == email)
        r = await client.post("/api/v1/auth/verify-email", json={"token": token_from(mail.text, "/verify-email")})
        assert r.status_code == 200, r.text
        user = ApiUser(client=client, email=email, data=r.json()["user"])
        workspaces = (await client.get("/api/v1/workspaces")).json()
        user.workspace_id = workspaces[0]["id"]
        return user

    return make


@pytest.fixture(scope="session")
def tools_server() -> Iterator[mcp_servers.RunningServer]:
    running = mcp_servers.start(mcp_servers.build_tools_server())
    yield running
    running.stop()


@pytest.fixture(scope="session")
def auth_server() -> Iterator[mcp_servers.RunningServer]:
    running = mcp_servers.start(mcp_servers.build_auth_server(),
                                wrap={"Authorization": "Bearer s3cret-token-value", "X-Team": "qa"})
    yield running
    running.stop()
