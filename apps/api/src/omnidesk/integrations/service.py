"""Connection service: connect (OAuth or pasted token), refresh, run tools, test and disconnect.

Security properties:
* OAuth state, PKCE verifier, workspace and user are bound in a signed, HttpOnly, 10-minute cookie;
  the callback rejects any mismatch (CSRF / account-swap protection).
* Tokens are stored only through the SecretStore (AES-256-GCM, bound to the workspace).
* A connection is personal: the API layer lets only its owner run tools or see results.
* No database transaction is held open while waiting on a provider.
"""

from __future__ import annotations

import re
import secrets as pysecrets
import time
import uuid
from dataclasses import dataclass
from typing import Any

import httpx
import structlog
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.core.config import Settings
from omnidesk.core.ratelimit import Limiter, LimitExceeded
from omnidesk.core.security import sign_state, utcnow
from omnidesk.integrations import connectors as _connectors  # noqa: F401  (registers connectors)
from omnidesk.integrations.base import REGISTRY, CallContext, Connector, TokenConnector
from omnidesk.integrations.http import ApiClient, ConnectorError
from omnidesk.integrations.oauth import OAuthClient, build_oauth_clients
from omnidesk.mcp.policy import ExecutionBlocked, evaluate_connection
from omnidesk.mcp.registry import canonical_definition, default_policy, definition_hash
from omnidesk.mcp.results import normalize_data
from omnidesk.models import AppConnection, McpExecution, McpServer, McpTool
from omnidesk.services.entitlements import Entitlements
from omnidesk.services.oauth import pkce_pair
from omnidesk.services.secrets import DatabaseSecretStore

log = structlog.get_logger(__name__)

CONNECT_COOKIE = "od_connect"
CONNECT_COOKIE_PATH = "/api/v1/connections/oauth"
REFRESH_MARGIN_SECONDS = 120


@dataclass(frozen=True)
class OAuthStart:
    url: str
    state_cookie: str


def connection_title(connector: Connector | None, connection: AppConnection) -> str:
    name = connector.definition.name if connector else connection.connector_key
    return f"{name} ({connection.account_label})"[:80]


def _finish(execution: McpExecution, status: str, error: tuple[str, str] | None = None) -> None:
    execution.status = status
    execution.finished_at = utcnow()
    if execution.started_at is None:
        execution.started_at = execution.finished_at
    if error:
        execution.error_code, execution.error_message = error[0], error[1][:2000]


class ConnectionService:
    def __init__(self, settings: Settings, secrets: DatabaseSecretStore, limiter: Limiter,
                 http: httpx.AsyncClient | None = None) -> None:
        self.settings = settings
        self.secrets = secrets
        self.limiter = limiter
        self.http = http or httpx.AsyncClient(follow_redirects=False)
        self.oauth: dict[str, OAuthClient] = build_oauth_clients(settings, self.http)

    async def close(self) -> None:
        await self.http.aclose()

    # -- catalogue --------------------------------------------------------------
    @staticmethod
    def connector(key: str) -> Connector | None:
        return REGISTRY.get(key)

    def is_configured(self, connector: Connector) -> bool:
        return connector.oauth_provider is None or connector.oauth_provider in self.oauth

    def callback_url(self, provider: str) -> str:
        return f"{self.settings.api_base_url}/api/v1/connections/oauth/{provider}/callback"

    def api_client(self, connector: Connector, credentials: dict[str, Any]) -> ApiClient:
        headers: dict[str, str] = getattr(connector, "client_headers", dict)()
        return ApiClient(self.http, connector.definition.name, credentials, headers,
                         timeout=self.settings.connector_timeout_seconds)

    # -- connecting -------------------------------------------------------------
    def start_oauth(self, connector: Connector, *, workspace_id: uuid.UUID, user_id: uuid.UUID,
                    return_to: str) -> OAuthStart:
        assert connector.oauth_provider is not None
        client = self.oauth.get(connector.oauth_provider)
        if client is None:
            raise ConnectorError("connector_not_configured", f"{connector.definition.name} isn't set up on this "
                                 "server yet. Ask the platform administrator to add its OAuth credentials.")
        verifier, challenge = pkce_pair()
        state = pysecrets.token_urlsafe(24)
        url = client.authorization_url(scopes=connector.scopes, state=state,
                                       redirect_uri=self.callback_url(connector.oauth_provider),
                                       code_challenge=challenge)
        cookie = sign_state(self.settings, {
            "k": "connect", "c": connector.definition.key, "p": connector.oauth_provider, "w": str(workspace_id),
            "u": str(user_id), "s": state, "v": verifier, "r": return_to}, self.settings.oauth_state_ttl)
        return OAuthStart(url, cookie)

    async def finish_oauth(self, session: AsyncSession, connector: Connector, *, workspace_id: uuid.UUID,
                           user_id: uuid.UUID, code: str, code_verifier: str,
                           entitlements: Entitlements) -> AppConnection:
        assert connector.oauth_provider is not None
        client = self.oauth.get(connector.oauth_provider)
        if client is None:
            raise ConnectorError("connector_not_configured", f"{connector.definition.name} isn't set up.")
        await session.commit()  # don't hold a transaction while talking to the provider
        tokens = await client.exchange(code=code, code_verifier=code_verifier,
                                       redirect_uri=self.callback_url(connector.oauth_provider))
        granted = set(re.split(r"[\s,]+", tokens.get("scope") or "")) - {""}
        missing = [s for s in connector.scopes if granted and s not in granted
                   and s not in ("openid", "email", "profile")]
        if missing:
            raise ConnectorError("missing_permissions", "Some permissions weren't granted. Connect again and "
                                 "allow all requested access: " + ", ".join(missing))
        identity = await connector.identify(self.api_client(connector, tokens))
        return await self._upsert(session, connector, workspace_id=workspace_id, user_id=user_id,
                                  account_id=identity.account_id, label=identity.label, credentials=tokens,
                                  scopes=sorted(granted) or list(connector.scopes), entitlements=entitlements)

    async def connect_with_token(self, session: AsyncSession, connector: TokenConnector, *,
                                 workspace_id: uuid.UUID, user_id: uuid.UUID, token: str,
                                 entitlements: Entitlements) -> AppConnection:
        problem = connector.validate_token(token)
        if problem:
            raise ConnectorError("invalid_token", problem)
        credentials = connector.credentials_from_token(token)
        await session.commit()
        try:
            identity = await connector.identify(self.api_client(connector, credentials))
        except ConnectorError as err:
            if err.code == "auth_failed":
                raise ConnectorError("invalid_token", f"{connector.definition.name} rejected this token.") from err
            raise
        return await self._upsert(session, connector, workspace_id=workspace_id, user_id=user_id,
                                  account_id=identity.account_id, label=identity.label, credentials=credentials,
                                  scopes=[], entitlements=entitlements)

    async def _unique_slug(self, session: AsyncSession, base: str) -> str:
        taken = set((await session.execute(
            select(AppConnection.slug).where(AppConnection.slug.startswith(base)))).scalars())
        taken |= set((await session.execute(select(McpServer.slug).where(McpServer.slug.startswith(base)))).scalars())
        if base not in taken:
            return base
        for n in range(2, 1000):
            if f"{base[:36]}_{n}" not in taken:
                return f"{base[:36]}_{n}"
        raise ConnectorError("too_many_connections", "Too many connections for this app.")

    async def _upsert(self, session: AsyncSession, connector: Connector, *, workspace_id: uuid.UUID,
                      user_id: uuid.UUID, account_id: str, label: str, credentials: dict[str, Any],
                      scopes: list[str], entitlements: Entitlements) -> AppConnection:
        key = connector.definition.key
        connection = (await session.execute(select(AppConnection).where(
            AppConnection.user_id == user_id, AppConnection.connector_key == key,
            AppConnection.account_id == account_id))).scalar_one_or_none()
        if connection is None:
            count = int((await session.execute(select(func.count()).select_from(AppConnection))).scalar_one())
            if (cap := entitlements.limit("connected_apps")) is not None and count >= cap:
                raise ConnectorError("plan_limit", f"Your {entitlements.plan_name} plan allows {cap} connected "
                                     "apps. Disconnect one or upgrade your plan.")
            connection = AppConnection(workspace_id=workspace_id, user_id=user_id, connector_key=key,
                                       slug=await self._unique_slug(session, key), account_id=account_id[:255],
                                       account_label=label[:255], scopes=scopes, status="active")
            session.add(connection)
            await session.flush()
        connection.account_label, connection.scopes = label[:255], scopes
        connection.status, connection.last_error = "active", None
        await self._store_credentials(session, connection, credentials)
        await self.sync_tools(session, connection, connector)
        return connection

    async def _store_credentials(self, session: AsyncSession, connection: AppConnection,
                                 credentials: dict[str, Any]) -> None:
        old = connection.credential_secret_id
        secret = await self.secrets.put(session, workspace_id=connection.workspace_id, purpose="app_connection",
                                        value=credentials)
        connection.credential_secret_id = secret.id
        await session.flush()
        await self.secrets.delete(session, old)

    async def sync_tools(self, session: AsyncSession, connection: AppConnection, connector: Connector) -> None:
        """Register the connector's tools. First-party tools start enabled: read-only ones run directly,
        anything that writes, sends or deletes requires approval by default."""
        now = utcnow()
        existing = {t.name: t for t in (await session.execute(
            select(McpTool).where(McpTool.connection_id == connection.id))).scalars()}
        current = {t.name for t in connector.tools()}
        for tool in connector.tools():
            definition = canonical_definition(tool.as_definition())
            digest = definition_hash(definition)
            row = existing.get(tool.name)
            if row is None:
                session.add(McpTool(
                    workspace_id=connection.workspace_id, connection_id=connection.id, name=tool.name,
                    qualified_name=f"{connection.slug}__{tool.name}", title=tool.title, description=tool.description,
                    input_schema=definition["input_schema"], output_schema=None, annotations=definition["annotations"],
                    definition_hash=digest, enabled=True, policy=default_policy(definition), review_state="approved",
                    is_available=True, last_seen_at=now))
                continue
            row.last_seen_at, row.is_available = now, True
            if row.definition_hash != digest:  # shipped with an OmniDesk upgrade: trusted, keep the user's policy
                row.title, row.description = tool.title, tool.description
                row.input_schema, row.annotations = definition["input_schema"], definition["annotations"]
                row.definition_hash = digest
        for name, row in existing.items():
            if name not in current:
                row.is_available = False
        await session.flush()

    # -- credentials --------------------------------------------------------------
    async def credentials(self, session: AsyncSession, connection: AppConnection, connector: Connector, *,
                          force_refresh: bool = False) -> dict[str, Any]:
        if connection.credential_secret_id is None:
            raise ConnectorError("auth_failed", "This connection has no saved credentials. Reconnect it.")
        creds: dict[str, Any] = await self.secrets.get(session, connection.credential_secret_id)
        if connector.oauth_provider is None:
            return creds
        expires_at = creds.get("expires_at")
        if not force_refresh and not (expires_at and float(expires_at) - time.time() < REFRESH_MARGIN_SECONDS):
            return creds
        client = self.oauth.get(connector.oauth_provider)
        if client is None:
            raise ConnectorError("connector_not_configured",
                                 f"{connector.definition.name} isn't set up on this server.")
        await session.commit()
        refreshed = await client.refresh(creds)
        await self._store_credentials(session, connection, refreshed)
        return refreshed

    # -- running tools --------------------------------------------------------------
    async def run_tool(self, session: AsyncSession, execution: McpExecution, tool: McpTool,
                       connection: AppConnection) -> None:
        connector = self.connector(connection.connector_key)
        try:
            if connector is None:
                raise ExecutionBlocked("tool_unavailable", "This app is no longer supported.")
            evaluate_connection(connection, tool)
            if tool.definition_hash != execution.tool_definition_hash:
                raise ExecutionBlocked("tool_changed", "The action changed after this call was requested.")
        except ExecutionBlocked as blocked:
            _finish(execution, "failed", error=(blocked.code, blocked.message))
            return
        execution.status, execution.started_at = "running", utcnow()
        started = time.perf_counter()
        ctx = CallContext(account_id=connection.account_id)
        try:
            async with self.limiter.concurrency(f"mcp:{execution.workspace_id}",
                                                self.settings.mcp_max_concurrent_executions,
                                                ttl_seconds=int(self.settings.connector_timeout_seconds) * 3 + 30):
                creds = await self.credentials(session, connection, connector)
                await session.commit()
                try:
                    data = await connector.call(tool.name, execution.arguments, self.api_client(connector, creds), ctx)
                except ConnectorError as err:
                    if err.code != "auth_failed" or not creds.get("refresh_token"):
                        raise
                    creds = await self.credentials(session, connection, connector, force_refresh=True)
                    await session.commit()
                    data = await connector.call(tool.name, execution.arguments, self.api_client(connector, creds), ctx)
        except LimitExceeded:
            _finish(execution, "failed",
                    error=("concurrency_limited", "Too many actions are running in this workspace."))
            return
        except ConnectorError as err:
            execution.duration_ms = int((time.perf_counter() - started) * 1000)
            if err.code == "auth_failed":
                connection.status, connection.last_error = "expired", err.message[:1000]
            message = err.message + (f" Retry after {err.retry_after}s." if err.retry_after else "")
            _finish(execution, "failed", error=(err.code, message))
            log.info("connector_call_failed", connector=connection.connector_key, tool=tool.name, code=err.code)
            return
        execution.duration_ms = int((time.perf_counter() - started) * 1000)
        connection.status, connection.last_error, connection.last_used_at = "active", None, utcnow()
        execution.result = normalize_data(data, self.settings.connector_max_result_bytes)
        _finish(execution, "succeeded")

    async def test(self, session: AsyncSession, connection: AppConnection) -> ConnectorError | None:
        connector = self.connector(connection.connector_key)
        if connector is None:
            return ConnectorError("tool_unavailable", "This app is no longer supported.")
        try:
            creds = await self.credentials(session, connection, connector)
            await session.commit()
            identity = await connector.identify(self.api_client(connector, creds))
        except ConnectorError as err:
            if err.code == "auth_failed":
                connection.status = "expired"
            connection.last_error = err.message[:1000]
            return err
        connection.status, connection.last_error = "active", None
        connection.account_label = identity.label[:255]
        return None

    async def disconnect(self, session: AsyncSession, connection: AppConnection) -> None:
        """Revoke at the provider (best effort), then delete the credentials and the connection."""
        connector = self.connector(connection.connector_key)
        secret_id = connection.credential_secret_id
        if connector and connector.oauth_provider and secret_id and connector.oauth_provider in self.oauth:
            try:
                creds = await self.secrets.get(session, secret_id)
                await self.oauth[connector.oauth_provider].revoke(creds)
            except Exception as exc:  # revocation is best effort; the user can also revoke at the provider
                log.warning("connector_revoke_failed", connector=connection.connector_key, error=type(exc).__name__)
        await session.delete(connection)
        await session.flush()
        await self.secrets.delete(session, secret_id)
