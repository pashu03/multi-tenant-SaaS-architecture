"""MCP Gateway service: orchestrates DB state, credentials, policy, quotas and the protocol client.

Transaction discipline: no database transaction is held open while waiting on a remote MCP server.
State transitions (pending → running → finished) are committed separately, and the tenant RLS
context is re-applied automatically at the start of each transaction.
"""

from __future__ import annotations

import json
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

import structlog
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.core.config import Settings
from omnidesk.core.errors import Conflict, TooManyRequests, Unprocessable
from omnidesk.core.ratelimit import Limiter, LimitExceeded
from omnidesk.core.security import utcnow
from omnidesk.mcp.client import Endpoint, GatewayError, McpGatewayClient, ProbeResult
from omnidesk.mcp.policy import ExecutionBlocked, evaluate, evaluate_connection
from omnidesk.mcp.registry import SyncStats, sync_tools
from omnidesk.mcp.results import argument_errors, normalize_result, output_schema_errors
from omnidesk.models import AppConnection, McpExecution, McpServer, McpTool, WorkspaceMember
from omnidesk.services import audit
from omnidesk.services.entitlements import Entitlements
from omnidesk.services.secrets import DatabaseSecretStore

if TYPE_CHECKING:
    from omnidesk.integrations.service import ConnectionService
    from omnidesk.services.notifications import Notifier

log = structlog.get_logger(__name__)

MAX_ARGUMENT_BYTES = 64 * 1024


@dataclass(frozen=True)
class TestOutcome:
    ok: bool
    probe: ProbeResult | None
    error: GatewayError | None


class McpService:
    def __init__(self, settings: Settings, client: McpGatewayClient, secrets: DatabaseSecretStore,
                 limiter: Limiter) -> None:
        self.settings = settings
        self.client = client
        self.secrets = secrets
        self.limiter = limiter
        self.connections: ConnectionService | None = None  # set by build_services (native app connectors)
        self.notifier: Notifier | None = None  # set by build_services

    # -- credentials --------------------------------------------------------
    async def endpoint_for(self, session: AsyncSession, server: McpServer) -> Endpoint:
        headers: dict[str, str] = {}
        if server.headers_secret_id:
            headers.update(await self.secrets.get(session, server.headers_secret_id))
        if server.credential_secret_id:
            credential = await self.secrets.get(session, server.credential_secret_id)
            if server.auth_type == "bearer":
                headers["Authorization"] = f"Bearer {credential}"
            elif server.auth_type == "api_key" and server.auth_header_name:
                headers[server.auth_header_name] = credential
        return Endpoint(url=server.url, transport=server.transport, headers=headers,
                        timeout_seconds=float(server.timeout_seconds))

    # -- health / circuit breaker ----------------------------------------
    def _record_success(self, server: McpServer, probe: ProbeResult | None = None) -> None:
        server.status = "healthy" if server.enabled else "disconnected"
        server.consecutive_failures = 0
        server.circuit_open_until = None
        server.last_error = None
        server.last_checked_at = utcnow()
        if probe is not None:
            server.protocol_version = probe.protocol_version
            server.server_info = probe.server_info
            server.capabilities = probe.capabilities
            server.instructions = probe.instructions[:8000] if probe.instructions else None

    def _record_failure(self, server: McpServer, error: GatewayError) -> None:
        server.consecutive_failures += 1
        server.last_error = f"{error.code}: {error.message}"[:1000]
        server.last_checked_at = utcnow()
        if not server.enabled:
            server.status = "disconnected"
        elif server.consecutive_failures >= self.settings.mcp_circuit_failure_threshold:
            server.status = "unhealthy"
            server.circuit_open_until = utcnow() + timedelta(seconds=self.settings.mcp_circuit_open_seconds)
        else:
            server.status = "degraded" if server.status == "healthy" else "unhealthy"

    # -- operations ---------------------------------------------------------
    async def test(self, session: AsyncSession, server: McpServer) -> TestOutcome:
        endpoint = await self.endpoint_for(session, server)
        await session.commit()  # release the connection while we wait on the network
        try:
            probe = await self.client.probe(endpoint)
        except GatewayError as err:
            self._record_failure(server, err)
            return TestOutcome(False, None, err)
        self._record_success(server, probe)
        return TestOutcome(True, probe, None)

    async def discover(self, session: AsyncSession, server: McpServer) -> SyncStats:
        endpoint = await self.endpoint_for(session, server)
        enabled = dict(server.enabled_capabilities or {})
        await session.commit()
        try:
            discovery = await self.client.discover(endpoint, enabled)
        except GatewayError as err:
            self._record_failure(server, err)
            await session.commit()
            raise
        self._record_success(server, discovery.probe)
        stats = await sync_tools(session, server, discovery.tools if enabled.get("tools", True) else [])
        server.discovered_resources = [
            {k: r.get(k) for k in ("uri", "name", "title", "description", "mime_type")} for r in discovery.resources
        ]
        server.discovered_prompts = [
            {"name": p.get("name"), "title": p.get("title"), "description": p.get("description"),
             "arguments": [{"name": a.get("name"), "description": a.get("description"),
                            "required": bool(a.get("required"))} for a in (p.get("arguments") or [])]}
            for p in discovery.prompts
        ]
        server.last_discovered_at = utcnow()
        return stats

    async def request_execution(
        self, session: AsyncSession, *, tool: McpTool, arguments: dict[str, Any], user_id: uuid.UUID,
        source: str, entitlements: Entitlements, server: McpServer | None = None,
        connection: AppConnection | None = None, source_name: str | None = None, force_approval: bool = False,
    ) -> McpExecution:
        """Validate and record an execution request. Raises before anything runs if it is not allowed.

        The tool comes from either a custom MCP server or a native app connection; both share the same
        policy, schema validation, quota, rate limit, approval flow and execution log.
        """
        try:
            if server is not None:
                decision = evaluate(server, tool, utcnow())
            else:
                assert connection is not None
                decision = evaluate_connection(connection, tool)
        except ExecutionBlocked as blocked:
            raise Conflict(blocked.message, code=blocked.code) from blocked
        if len(json.dumps(arguments)) > MAX_ARGUMENT_BYTES:
            raise Unprocessable("Tool arguments are too large.", code="invalid_arguments")
        errors = argument_errors(tool.input_schema or {"type": "object"}, arguments)
        if errors:
            raise Unprocessable("The arguments do not match the tool's input schema.", code="invalid_arguments",
                                errors=errors)
        await self._check_quota(session, tool.workspace_id, entitlements)
        try:
            await self.limiter.hit(f"mcp:{tool.workspace_id}", self.settings.mcp_execution_rate_per_minute, 60)
        except LimitExceeded as exc:
            raise TooManyRequests("Tool execution rate limit reached for this workspace.",
                                  headers={"Retry-After": str(exc.retry_after)}) from exc
        execution = McpExecution(
            workspace_id=tool.workspace_id, server_id=server.id if server else None,
            connection_id=connection.id if connection else None, tool_id=tool.id,
            server_name=(server.name if server else source_name or "App")[:80],
            tool_name=tool.name, qualified_name=tool.qualified_name, tool_definition_hash=tool.definition_hash,
            status="pending_approval" if decision.needs_approval or force_approval else "running", source=source,
            arguments=arguments, requested_by=user_id,
        )
        session.add(execution)
        await session.flush()
        if execution.status == "pending_approval":
            await self._notify_pending(session, execution, connection)
        return execution

    async def _notify_pending(self, session: AsyncSession, execution: McpExecution,
                              connection: AppConnection | None) -> None:
        """Tell whoever must decide, unless it's the requester, who is already looking at it."""
        if self.notifier is None:
            return
        background = execution.source == "workflow"
        kwargs: dict[str, Any] = {
            "workspace_id": execution.workspace_id, "kind": "approval_requested",
            "title": f"Approval needed: {execution.tool_name}"[:200],
            "body": f"{execution.server_name} - requested by {'a workflow' if background else 'a member'}.",
            "link": f"/w/{execution.workspace_id}/executions?status=pending_approval",
            "dedupe_key": f"approval:{execution.id}"}
        if connection is not None:
            if background or connection.user_id != execution.requested_by:
                await self.notifier.notify(session, user_id=connection.user_id, **kwargs)
            return
        rows = (await session.execute(select(WorkspaceMember.user_id).where(
            WorkspaceMember.workspace_id == execution.workspace_id,
            WorkspaceMember.role.in_(("owner", "admin"))))).scalars().all()
        for user_id in rows:
            if background or user_id != execution.requested_by:
                await self.notifier.notify(session, user_id=user_id, **kwargs)

    async def _check_quota(self, session: AsyncSession, workspace_id: uuid.UUID, ent: Entitlements) -> None:
        cap = ent.limit("tool_executions_daily")
        if cap is None:
            return
        start = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
        used = int((await session.execute(
            select(func.count()).select_from(McpExecution)
            .where(McpExecution.workspace_id == workspace_id, McpExecution.created_at >= start)
        )).scalar_one())
        ent.ensure_within("tool_executions_daily", used, label="tool executions per day")

    async def run(self, session: AsyncSession, execution: McpExecution, tool: McpTool,
                  server: McpServer | None = None, connection: AppConnection | None = None) -> None:
        """Execute a recorded, authorised execution and persist the outcome."""
        if connection is not None:
            assert self.connections is not None
            await self.connections.run_tool(session, execution, tool, connection)
            return
        assert server is not None
        # Re-check policy at run time: the tool or server may have changed since the request/approval.
        try:
            evaluate(server, tool, utcnow())
            if tool.definition_hash != execution.tool_definition_hash:
                raise ExecutionBlocked("tool_changed", "The tool definition changed after this call was requested.")
        except ExecutionBlocked as blocked:
            self._finish(execution, "failed", error=(blocked.code, blocked.message))
            return

        endpoint = await self.endpoint_for(session, server)
        execution.status = "running"
        execution.started_at = utcnow()
        await session.commit()

        annotations = tool.annotations or {}
        retry_safe = bool(annotations.get("read_only_hint") or annotations.get("idempotent_hint"))
        started = time.perf_counter()
        try:
            async with self.limiter.concurrency(f"mcp:{execution.workspace_id}",
                                                self.settings.mcp_max_concurrent_executions,
                                                ttl_seconds=int(endpoint.timeout_seconds) + 30):
                raw = await self.client.call_tool(endpoint, tool.name, execution.arguments, retry_safe=retry_safe)
        except LimitExceeded:
            self._finish(execution, "failed", error=("concurrency_limited",
                                                     "Too many tool calls are running in this workspace."))
            return
        except GatewayError as err:
            execution.duration_ms = int((time.perf_counter() - started) * 1000)
            if err.code in ("connection_failed", "timeout", "auth_failed", "url_not_allowed"):
                self._record_failure(server, err)
            self._finish(execution, "failed", error=(err.code, err.message))
            return
        execution.duration_ms = int((time.perf_counter() - started) * 1000)
        self._record_success(server)
        result = normalize_result(raw, self.settings.mcp_max_result_bytes)
        execution.result = result
        schema_errors = output_schema_errors(tool.output_schema, result)
        if schema_errors:
            self._finish(execution, "failed", error=("output_schema_violation",
                                                     "Tool output did not match its declared schema: "
                                                     + "; ".join(schema_errors)))
        elif result["is_error"]:
            self._finish(execution, "failed", error=("tool_error", "The tool reported an error."))
        else:
            self._finish(execution, "succeeded")

    @staticmethod
    def _finish(execution: McpExecution, status: str, error: tuple[str, str] | None = None) -> None:
        execution.status = status
        execution.finished_at = utcnow()
        if execution.started_at is None:
            execution.started_at = execution.finished_at
        if error:
            execution.error_code, execution.error_message = error[0], error[1][:2000]


async def record_execution_audit(session: AsyncSession, execution: McpExecution, actor: uuid.UUID | None,
                                 meta: audit.RequestMeta | None) -> None:
    await audit.record(
        session, "mcp.tool.executed", workspace_id=execution.workspace_id, actor_user_id=actor,
        target_type="mcp_execution", target_id=execution.id, meta=meta,
        metadata={"tool": execution.qualified_name, "status": execution.status, "error_code": execution.error_code,
                  "source": execution.source},
    )
