"""/api/v1/workspaces/{workspace_id}/mcp — custom MCP servers, tool registry, executions and approvals."""

from __future__ import annotations

import re
import uuid
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.api import schemas as s
from omnidesk.api.deps import MetaDep, ServicesDep, SessionDep, WorkspaceContext, require
from omnidesk.api.pagination import page_of, paginate
from omnidesk.api.serializers import executions_out, server_out, tool_out
from omnidesk.api.visibility import visible_executions
from omnidesk.core.errors import Conflict, Forbidden, NotFound, Unprocessable
from omnidesk.core.net import EgressDenied, validate_header_name, validate_header_value
from omnidesk.core.security import utcnow
from omnidesk.mcp.client import GatewayError
from omnidesk.mcp.service import record_execution_audit
from omnidesk.models import AppConnection, McpExecution, McpServer, McpTool
from omnidesk.services import audit, entitlements
from omnidesk.services.secrets import secret_hint

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/mcp", tags=["mcp"])

Read = Annotated[WorkspaceContext, Depends(require("mcp.read"))]
Manage = Annotated[WorkspaceContext, Depends(require("mcp.manage"))]
Execute = Annotated[WorkspaceContext, Depends(require("mcp.execute"))]


def _server_slug(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:32].strip("_")
    return slug or "server"


async def _unique_slug(session: AsyncSession, name: str) -> str:
    base = _server_slug(name)
    taken = set((await session.execute(select(McpServer.slug).where(McpServer.slug.startswith(base)))).scalars())
    # Server and app-connection slugs share the tool namespace (`<slug>__<tool>`).
    taken |= set((await session.execute(
        select(AppConnection.slug).where(AppConnection.slug.startswith(base)))).scalars())
    if base not in taken:
        return base
    for n in range(2, 1000):
        candidate = f"{base[:36]}_{n}"
        if candidate not in taken:
            return candidate
    raise Conflict("Too many servers with this name.", code="name_taken")


async def _check_url(services: ServicesDep, url: str) -> None:
    try:
        await services.egress.check_url(url)
    except EgressDenied as exc:
        raise Unprocessable(f"This URL is not allowed: {exc.reason}.", code="url_not_allowed",
                            errors=[{"loc": ["body", "url"], "msg": exc.reason}]) from exc


def _check_headers(custom: dict[str, str] | None, auth: Any) -> None:
    errors: list[dict[str, Any]] = []
    for name, value in (custom or {}).items():
        try:
            validate_header_name(name)
            validate_header_value(value)
        except ValueError as exc:
            errors.append({"loc": ["body", "custom_headers", name], "msg": str(exc)})
    if isinstance(auth, s.AuthApiKey):
        try:
            validate_header_name(auth.header_name)
        except ValueError as exc:
            errors.append({"loc": ["body", "auth", "header_name"], "msg": str(exc)})
        if auth.header_name.lower() in {h.lower() for h in (custom or {})}:
            errors.append({"loc": ["body", "auth", "header_name"], "msg": "conflicts with a custom header"})
    if errors:
        raise Unprocessable("One or more headers cannot be configured.", code="header_not_allowed", errors=errors)


async def _apply_auth(session: AsyncSession, services: ServicesDep, server: McpServer, auth: Any) -> None:
    await services.secrets.delete(session, server.credential_secret_id)
    server.credential_secret_id = None
    server.credential_hint = None
    server.auth_header_name = None
    server.auth_type = auth.type
    value = auth.token if isinstance(auth, s.AuthBearer) else auth.api_key if isinstance(auth, s.AuthApiKey) else None
    if isinstance(auth, s.AuthApiKey):
        server.auth_header_name = auth.header_name
    if value:
        secret = await services.secrets.put(session, workspace_id=server.workspace_id, purpose="mcp_credential",
                                            value=value, hint=secret_hint(value))
        server.credential_secret_id = secret.id
        server.credential_hint = secret.hint


async def _apply_headers(session: AsyncSession, services: ServicesDep, server: McpServer,
                         headers: dict[str, str]) -> None:
    await services.secrets.delete(session, server.headers_secret_id)
    server.headers_secret_id = None
    server.custom_header_names = sorted(headers)
    if headers:  # header values may carry secrets (tenant ids, keys): stored encrypted, names only are exposed
        secret = await services.secrets.put(session, workspace_id=server.workspace_id, purpose="mcp_headers",
                                            value=headers)
        server.headers_secret_id = secret.id


async def _tool_counts(session: AsyncSession, server_ids: list[uuid.UUID]) -> dict[uuid.UUID, tuple[int, int, int]]:
    if not server_ids:
        return {}
    rows = (await session.execute(
        select(McpTool.server_id, func.count(), func.count().filter(McpTool.enabled.is_(True)),
               func.count().filter(McpTool.review_state == "changed"))
        .where(McpTool.server_id.in_(server_ids)).group_by(McpTool.server_id)
    )).all()
    return {r[0]: (r[1], r[2], r[3]) for r in rows if r[0] is not None}


async def _server_response(session: AsyncSession, server: McpServer) -> s.McpServerOut:
    counts = (await _tool_counts(session, [server.id])).get(server.id, (0, 0, 0))
    return server_out(server, tool_count=counts[0], enabled_tool_count=counts[1], needing_review=counts[2])


async def _get_server(session: AsyncSession, server_id: uuid.UUID) -> McpServer:
    server = await session.get(McpServer, server_id)  # RLS: only rows of the current workspace are visible
    if server is None:
        raise NotFound("MCP server not found.", code="server_not_found")
    return server


async def _get_tool(session: AsyncSession, tool_id: uuid.UUID) -> tuple[McpTool, McpServer]:
    row = (await session.execute(
        select(McpTool, McpServer).join(McpServer, McpServer.id == McpTool.server_id).where(McpTool.id == tool_id)
    )).first()
    if row is None:
        raise NotFound("Tool not found.", code="tool_not_found")
    return row[0], row[1]


# ---- servers -----------------------------------------------------------------
@router.get("/servers", response_model=list[s.McpServerOut])
async def list_servers(ctx: Read, session: SessionDep) -> list[s.McpServerOut]:
    servers = (await session.execute(select(McpServer).order_by(McpServer.created_at))).scalars().all()
    counts = await _tool_counts(session, [sv.id for sv in servers])
    return [server_out(sv, tool_count=counts.get(sv.id, (0, 0, 0))[0],
                       enabled_tool_count=counts.get(sv.id, (0, 0, 0))[1],
                       needing_review=counts.get(sv.id, (0, 0, 0))[2]) for sv in servers]


@router.post("/servers", status_code=201, response_model=s.McpServerOut)
async def create_server(body: s.McpServerCreateIn, ctx: Manage, services: ServicesDep, session: SessionDep,
                        meta: MetaDep) -> s.McpServerOut:
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    ent.ensure_feature("custom_mcp_servers", label="Custom MCP servers")
    count = int((await session.execute(select(func.count()).select_from(McpServer))).scalar_one())
    ent.ensure_within("mcp_servers", count, label="MCP servers")
    if (await session.execute(select(McpServer.id).where(func.lower(McpServer.name) == body.name.lower()))).first():
        raise Conflict("A server with this name already exists.", code="name_taken")
    _check_headers(body.custom_headers, body.auth)
    await _check_url(services, body.url)
    server = McpServer(
        workspace_id=ctx.workspace_id, name=body.name, slug=await _unique_slug(session, body.name),
        description=body.description, url=body.url, transport=body.transport,
        timeout_seconds=min(body.timeout_seconds, services.settings.mcp_max_timeout_seconds),
        enabled=True, enabled_capabilities=body.enabled_capabilities.model_dump(), status="unknown",
        created_by=ctx.user.id, custom_header_names=[], discovered_resources=[], discovered_prompts=[],
        consecutive_failures=0,
    )
    session.add(server)
    await session.flush()
    await _apply_auth(session, services, server, body.auth)
    await _apply_headers(session, services, server, body.custom_headers or {})
    await audit.record(session, "mcp.server.created", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="mcp_server", target_id=server.id,
                       metadata={"name": server.name, "url": server.url, "auth_type": server.auth_type}, meta=meta)
    await session.flush()
    return await _server_response(session, server)


@router.get("/servers/{server_id}", response_model=s.McpServerOut)
async def get_server(server_id: uuid.UUID, ctx: Read, session: SessionDep) -> s.McpServerOut:
    return await _server_response(session, await _get_server(session, server_id))


@router.patch("/servers/{server_id}", response_model=s.McpServerOut)
async def update_server(server_id: uuid.UUID, body: s.McpServerUpdateIn, ctx: Manage, services: ServicesDep,
                        session: SessionDep, meta: MetaDep) -> s.McpServerOut:
    server = await _get_server(session, server_id)
    fields = body.model_dump(exclude_unset=True)
    _check_headers(body.custom_headers, body.auth)
    if body.url is not None and body.url != server.url:
        await _check_url(services, body.url)
        server.url = body.url
        server.status, server.consecutive_failures, server.circuit_open_until = "unknown", 0, None
    if body.name is not None and body.name != server.name:
        clash = (await session.execute(select(McpServer.id).where(
            func.lower(McpServer.name) == body.name.lower(), McpServer.id != server.id))).first()
        if clash:
            raise Conflict("A server with this name already exists.", code="name_taken")
        server.name = body.name  # slug (tool namespace) is stable for the server's lifetime
    if "description" in fields:
        server.description = body.description
    if body.transport is not None:
        server.transport = body.transport
    if body.timeout_seconds is not None:
        server.timeout_seconds = min(body.timeout_seconds, services.settings.mcp_max_timeout_seconds)
    if body.enabled_capabilities is not None:
        server.enabled_capabilities = body.enabled_capabilities.model_dump()
    if body.auth is not None:
        await _apply_auth(session, services, server, body.auth)
    if body.custom_headers is not None:
        await _apply_headers(session, services, server, body.custom_headers)
    await audit.record(session, "mcp.server.updated", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="mcp_server", target_id=server.id, metadata={"fields": sorted(fields)}, meta=meta)
    await session.flush()
    return await _server_response(session, server)


@router.delete("/servers/{server_id}", status_code=204)
async def delete_server(server_id: uuid.UUID, ctx: Manage, services: ServicesDep, session: SessionDep,
                        meta: MetaDep) -> Response:
    server = await _get_server(session, server_id)
    credential_id, headers_id = server.credential_secret_id, server.headers_secret_id
    await audit.record(session, "mcp.server.deleted", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="mcp_server", target_id=server.id, metadata={"name": server.name}, meta=meta)
    await session.delete(server)
    await session.flush()
    await services.secrets.delete(session, credential_id)
    await services.secrets.delete(session, headers_id)
    return Response(status_code=204)


@router.post("/servers/{server_id}/test", response_model=s.TestResultOut)
async def test_server(server_id: uuid.UUID, ctx: Manage, services: ServicesDep, session: SessionDep,
                      meta: MetaDep) -> s.TestResultOut:
    server = await _get_server(session, server_id)
    outcome = await services.mcp.test(session, server)
    await audit.record(session, "mcp.server.tested", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="mcp_server", target_id=server.id,
                       metadata={"ok": outcome.ok, "error_code": outcome.error.code if outcome.error else None},
                       meta=meta)
    if outcome.ok and outcome.probe:
        p = outcome.probe
        return s.TestResultOut(ok=True, latency_ms=p.latency_ms, protocol_version=p.protocol_version,
                               server_info=p.server_info, capabilities=p.capabilities)
    assert outcome.error is not None
    return s.TestResultOut(ok=False, error=s.GatewayErrorOut(code=outcome.error.code, message=outcome.error.message))


@router.post("/servers/{server_id}/discover", response_model=s.DiscoveryResultOut)
async def discover_server(server_id: uuid.UUID, ctx: Manage, services: ServicesDep, session: SessionDep,
                          meta: MetaDep) -> s.DiscoveryResultOut:
    server = await _get_server(session, server_id)
    try:
        stats = await services.mcp.discover(session, server)
    except GatewayError as err:
        raise Conflict(err.message, code=err.code) from err
    await audit.record(session, "mcp.server.discovered", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="mcp_server", target_id=server.id,
                       metadata={"added": stats.added, "updated": stats.updated, "removed": stats.removed,
                                 "changed": stats.changed_requiring_review, "rejected": len(stats.rejected)},
                       meta=meta)
    await session.flush()
    tools = (await session.execute(
        select(McpTool).where(McpTool.server_id == server.id).order_by(McpTool.name))).scalars().all()
    return s.DiscoveryResultOut(
        added=stats.added, updated=stats.updated, removed=stats.removed,
        changed_requiring_review=stats.changed_requiring_review, rejected=stats.rejected,
        tools=[tool_out(t, server.name) for t in tools],
        resources_count=len(server.discovered_resources), prompts_count=len(server.discovered_prompts),
    )


@router.post("/servers/{server_id}/disconnect", response_model=s.McpServerOut)
async def disconnect_server(server_id: uuid.UUID, ctx: Manage, session: SessionDep, meta: MetaDep) -> s.McpServerOut:
    server = await _get_server(session, server_id)
    server.enabled, server.status = False, "disconnected"
    await audit.record(session, "mcp.server.disconnected", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="mcp_server", target_id=server.id, meta=meta)
    await session.flush()
    return await _server_response(session, server)


@router.post("/servers/{server_id}/reconnect", response_model=s.McpServerOut)
async def reconnect_server(server_id: uuid.UUID, ctx: Manage, services: ServicesDep, session: SessionDep,
                           meta: MetaDep) -> s.McpServerOut:
    server = await _get_server(session, server_id)
    server.enabled = True
    server.circuit_open_until, server.consecutive_failures = None, 0
    outcome = await services.mcp.test(session, server)
    if not outcome.ok:
        server.enabled, server.status = False, "disconnected"
    await audit.record(session, "mcp.server.reconnected", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="mcp_server", target_id=server.id, metadata={"ok": outcome.ok}, meta=meta)
    await session.flush()
    return await _server_response(session, server)


@router.get("/servers/{server_id}/tools", response_model=list[s.McpToolOut])
async def list_server_tools(server_id: uuid.UUID, ctx: Read, session: SessionDep) -> list[s.McpToolOut]:
    server = await _get_server(session, server_id)
    tools = (await session.execute(
        select(McpTool).where(McpTool.server_id == server.id).order_by(McpTool.name))).scalars().all()
    return [tool_out(t, server.name) for t in tools]


@router.get("/servers/{server_id}/resources", response_model=list[s.McpResourceOut])
async def list_resources(server_id: uuid.UUID, ctx: Read, session: SessionDep) -> list[s.McpResourceOut]:
    server = await _get_server(session, server_id)
    return [s.McpResourceOut(**r) for r in server.discovered_resources]


@router.get("/servers/{server_id}/prompts", response_model=list[s.McpPromptOut])
async def list_prompts(server_id: uuid.UUID, ctx: Read, session: SessionDep) -> list[s.McpPromptOut]:
    server = await _get_server(session, server_id)
    return [s.McpPromptOut(**p) for p in server.discovered_prompts]


# ---- tools --------------------------------------------------------------------
@router.get("/tools", response_model=list[s.McpToolOut])
async def list_tools(ctx: Read, session: SessionDep) -> list[s.McpToolOut]:
    rows = (await session.execute(
        select(McpTool, McpServer.name).join(McpServer, McpServer.id == McpTool.server_id)
        .order_by(McpTool.qualified_name))).all()
    return [tool_out(t, name) for t, name in rows]


@router.patch("/tools/{tool_id}", response_model=s.McpToolOut)
async def update_tool(tool_id: uuid.UUID, body: s.McpToolUpdateIn, ctx: Manage, session: SessionDep,
                      meta: MetaDep) -> s.McpToolOut:
    tool, server = await _get_tool(session, tool_id)
    changes: dict[str, Any] = {}
    if body.acknowledge_change:
        if tool.review_state == "changed":
            tool.review_state = "approved"
            tool.previous_definition = None
            changes["acknowledged_change"] = tool.definition_hash
    if body.policy is not None and body.policy != tool.policy:
        changes["policy"] = {"from": tool.policy, "to": body.policy}
        tool.policy = body.policy
    if body.enabled is not None and body.enabled != tool.enabled:
        if body.enabled and tool.review_state == "changed":
            raise Conflict("Review and acknowledge the tool's changed definition before enabling it.",
                           code="tool_changed")
        if body.enabled and not tool.is_available:
            raise Conflict("The server no longer provides this tool.", code="tool_unavailable")
        tool.enabled = body.enabled
        if body.enabled:
            tool.review_state = "approved"
        changes["enabled"] = body.enabled
    if changes:
        await audit.record(session, "mcp.tool.updated", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                           target_type="mcp_tool", target_id=tool.id,
                           metadata={"tool": tool.qualified_name, **changes}, meta=meta)
    await session.flush()
    return tool_out(tool, server.name)


@router.post("/tools/{tool_id}/execute", response_model=s.ExecutionOut,
             responses={202: {"model": s.ExecutionOut, "description": "Approval required"}})
async def execute_tool(tool_id: uuid.UUID, body: s.ExecuteIn, ctx: Execute, services: ServicesDep,
                       session: SessionDep, meta: MetaDep) -> Any:
    tool, server = await _get_tool(session, tool_id)
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    execution = await services.mcp.request_execution(
        session, tool=tool, server=server, arguments=body.arguments, user_id=ctx.user.id, source="manual",
        entitlements=ent)
    if execution.status == "pending_approval":
        await audit.record(session, "mcp.tool.approval_requested", workspace_id=ctx.workspace_id,
                           actor_user_id=ctx.user.id, target_type="mcp_execution", target_id=execution.id,
                           metadata={"tool": tool.qualified_name}, meta=meta)
        await session.flush()
        out = (await executions_out(session, [execution]))[0]
        return JSONResponse(out.model_dump(mode="json"), status_code=202)
    await services.mcp.run(session, execution, tool, server)
    await record_execution_audit(session, execution, ctx.user.id, meta)
    await session.flush()
    return (await executions_out(session, [execution]))[0]


# ---- executions -------------------------------------------------------------
ExecStatus = Literal["pending_approval", "running", "succeeded", "failed", "rejected"]


@router.get("/executions", response_model=s.Page[s.ExecutionOut])
async def list_executions(ctx: Read, session: SessionDep, limit: Annotated[int, Query(ge=1, le=100)] = 25,
                          cursor: str | None = None, server_id: uuid.UUID | None = None,
                          tool_id: uuid.UUID | None = None, status: ExecStatus | None = None) -> s.Page[s.ExecutionOut]:
    stmt = select(McpExecution).where(visible_executions(ctx))
    if server_id:
        stmt = stmt.where(McpExecution.server_id == server_id)
    if tool_id:
        stmt = stmt.where(McpExecution.tool_id == tool_id)
    if status:
        stmt = stmt.where(McpExecution.status == status)
    rows = (await session.execute(paginate(stmt, McpExecution, cursor, limit))).scalars().all()
    items, next_cursor = page_of(list(rows), limit)
    return s.Page[s.ExecutionOut](items=await executions_out(session, items), next_cursor=next_cursor)


async def _get_execution(session: AsyncSession, execution_id: uuid.UUID, ctx: WorkspaceContext, *,
                         lock: bool = False) -> McpExecution:
    stmt = select(McpExecution).where(McpExecution.id == execution_id, visible_executions(ctx))
    if lock:
        stmt = stmt.with_for_update()
    execution = (await session.execute(stmt)).scalar_one_or_none()
    if execution is None:
        raise NotFound("Execution not found.", code="execution_not_found")
    return execution


@router.get("/executions/{execution_id}", response_model=s.ExecutionOut)
async def get_execution(execution_id: uuid.UUID, ctx: Read, session: SessionDep) -> s.ExecutionOut:
    return (await executions_out(session, [await _get_execution(session, execution_id, ctx)]))[0]


async def _check_can_decide(session: AsyncSession, execution: McpExecution,
                            ctx: WorkspaceContext) -> AppConnection | None:
    """MCP-server calls are approved by owners/admins. Calls through a personal app connection are
    confirmed by the connection's owner only: nobody else may act on their account."""
    if execution.connection_id is None:
        ctx.require("mcp.approve")
        return None
    connection = await session.get(AppConnection, execution.connection_id)
    if connection is None or connection.user_id != ctx.user.id:
        raise Forbidden("Only the person who connected this app can confirm its actions.",
                        code="connection_not_owned")
    return connection


@router.post("/executions/{execution_id}/approve", response_model=s.ExecutionOut)
async def approve_execution(execution_id: uuid.UUID, ctx: Read, services: ServicesDep, session: SessionDep,
                            meta: MetaDep) -> s.ExecutionOut:
    # Row lock + state check makes approval idempotent: a second approval cannot run the call twice.
    execution = await _get_execution(session, execution_id, ctx, lock=True)
    connection = await _check_can_decide(session, execution, ctx)
    if execution.status != "pending_approval":
        raise Conflict("This execution is no longer awaiting approval.", code="not_pending")
    if execution.tool_id is None:
        raise Conflict("The tool for this execution was removed.", code="tool_unavailable")
    if connection is not None:
        tool = await session.get(McpTool, execution.tool_id)
        if tool is None:
            raise Conflict("The tool for this execution was removed.", code="tool_unavailable")
        server = None
    else:
        tool, server = await _get_tool(session, execution.tool_id)
    execution.approved_by, execution.decided_at = ctx.user.id, utcnow()
    await audit.record(session, "mcp.tool.approved", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="mcp_execution", target_id=execution.id,
                       metadata={"tool": execution.qualified_name}, meta=meta)
    await services.mcp.run(session, execution, tool, server=server, connection=connection)
    await record_execution_audit(session, execution, ctx.user.id, meta)
    await services.workflows.on_execution_decided(session, execution)
    await session.flush()
    return (await executions_out(session, [execution]))[0]


@router.post("/executions/{execution_id}/reject", response_model=s.ExecutionOut)
async def reject_execution(execution_id: uuid.UUID, ctx: Read, services: ServicesDep, session: SessionDep,
                           meta: MetaDep) -> s.ExecutionOut:
    execution = await _get_execution(session, execution_id, ctx, lock=True)
    await _check_can_decide(session, execution, ctx)
    if execution.status != "pending_approval":
        raise Conflict("This execution is no longer awaiting approval.", code="not_pending")
    execution.status, execution.approved_by, execution.decided_at = "rejected", ctx.user.id, utcnow()
    execution.finished_at = utcnow()
    await audit.record(session, "mcp.tool.rejected", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="mcp_execution", target_id=execution.id,
                       metadata={"tool": execution.qualified_name}, meta=meta)
    await services.workflows.on_execution_decided(session, execution)
    await session.flush()
    return (await executions_out(session, [execution]))[0]



