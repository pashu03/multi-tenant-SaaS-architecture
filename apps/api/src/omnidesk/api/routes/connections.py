"""/api/v1/workspaces/{workspace_id}/connections — personal app connections (GitHub, Gmail, Telegram, …).

Rules:
* any member with `integrations.connect` can connect *their own* accounts;
* only a connection's owner can change its actions, run them, test it or see their results;
* the owner — or an owner/admin (`integrations.manage`) — can disconnect it.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any
from urllib.parse import urlencode

import structlog
from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.api import schemas as s
from omnidesk.api.deps import MetaDep, ServicesDep, SessionDep, WorkspaceContext, require
from omnidesk.api.serializers import executions_out, tool_out, users_by_id
from omnidesk.core.db import set_rls_context
from omnidesk.core.errors import Conflict, Forbidden, NotFound, PaymentRequired, Unprocessable
from omnidesk.core.security import TokenInvalid, constant_time_equals, verify_state
from omnidesk.integrations.base import REGISTRY
from omnidesk.integrations.http import ConnectorError
from omnidesk.integrations.service import CONNECT_COOKIE, CONNECT_COOKIE_PATH, connection_title
from omnidesk.mcp.service import record_execution_audit
from omnidesk.models import AppConnection, McpTool, User, WorkspaceMember
from omnidesk.services import audit, entitlements
from omnidesk.tenancy import permissions_for

log = structlog.get_logger(__name__)
router = APIRouter(tags=["connections"])
BASE = "/api/v1/workspaces/{workspace_id}/connections"

Read = Annotated[WorkspaceContext, Depends(require("integrations.read"))]
Connect = Annotated[WorkspaceContext, Depends(require("integrations.connect"))]


def _connector(key: str) -> Any:
    connector = REGISTRY.get(key)
    if connector is None:
        raise NotFound("This app can't be connected natively yet.", code="connector_not_found")
    return connector


def _connector_error(err: ConnectorError) -> Exception:
    if err.code == "plan_limit":
        return PaymentRequired(err.message, code="plan_limit")
    if err.code == "invalid_token":
        return Unprocessable(err.message, code="invalid_token")
    return Conflict(err.message, code=err.code)


async def _outs(session: AsyncSession, connections: list[AppConnection], me: uuid.UUID) -> list[s.ConnectionOut]:
    ids = [c.id for c in connections]
    counts: dict[uuid.UUID, tuple[int, int]] = {}
    if ids:
        rows = (await session.execute(
            select(McpTool.connection_id, func.count(), func.count().filter(McpTool.enabled.is_(True)))
            .where(McpTool.connection_id.in_(ids), McpTool.is_available.is_(True))
            .group_by(McpTool.connection_id))).all()
        counts = {r[0]: (r[1], r[2]) for r in rows if r[0] is not None}
    owners = await users_by_id(session, [c.user_id for c in connections])
    out = []
    for c in connections:
        connector = REGISTRY.get(c.connector_key)
        out.append(s.ConnectionOut(
            id=c.id, connector_key=c.connector_key,
            connector_name=connector.definition.name if connector else c.connector_key, slug=c.slug,
            account_label=c.account_label, scopes=list(c.scopes or []), status=c.status,  # type: ignore[arg-type]
            last_error=c.last_error if c.user_id == me else None, last_used_at=c.last_used_at,
            created_at=c.created_at, owner=owners.get(c.user_id), is_mine=c.user_id == me,
            tool_count=counts.get(c.id, (0, 0))[0], enabled_tool_count=counts.get(c.id, (0, 0))[1]))
    return out


async def _out(session: AsyncSession, connection: AppConnection, me: uuid.UUID) -> s.ConnectionOut:
    return (await _outs(session, [connection], me))[0]


async def _get(session: AsyncSession, connection_id: uuid.UUID) -> AppConnection:
    connection = await session.get(AppConnection, connection_id)  # RLS: current workspace only
    if connection is None:
        raise NotFound("Connection not found.", code="connection_not_found")
    return connection


async def _own(session: AsyncSession, connection_id: uuid.UUID, ctx: WorkspaceContext) -> AppConnection:
    connection = await _get(session, connection_id)
    if connection.user_id != ctx.user.id:
        raise Forbidden("Only the person who connected this app can use or change it.", code="connection_not_owned")
    return connection


async def _tool(session: AsyncSession, connection: AppConnection, tool_id: uuid.UUID) -> McpTool:
    tool = (await session.execute(select(McpTool).where(
        McpTool.id == tool_id, McpTool.connection_id == connection.id))).scalar_one_or_none()
    if tool is None:
        raise NotFound("Action not found.", code="tool_not_found")
    return tool


# ---- list / connect ------------------------------------------------------------
@router.get(BASE, response_model=list[s.ConnectionOut])
async def list_connections(ctx: Read, session: SessionDep) -> list[s.ConnectionOut]:
    rows = (await session.execute(select(AppConnection).order_by(AppConnection.created_at))).scalars().all()
    return await _outs(session, list(rows), ctx.user.id)


@router.post(BASE + "/{connector_key}/authorize", response_model=s.ConnectAuthorizeOut)
async def authorize(connector_key: str, ctx: Connect, services: ServicesDep,
                    response: Response) -> s.ConnectAuthorizeOut:
    connector = _connector(connector_key)
    if connector.oauth_provider is None:
        raise Conflict("This app is connected with a token, not a sign-in.", code="token_required")
    try:
        start = services.connections.start_oauth(connector, workspace_id=ctx.workspace_id, user_id=ctx.user.id,
                                                 return_to="/applications")
    except ConnectorError as err:
        raise _connector_error(err) from err
    response.set_cookie(CONNECT_COOKIE, start.state_cookie, max_age=services.settings.oauth_state_ttl, httponly=True,
                        secure=services.settings.cookie_secure, samesite="lax", path=CONNECT_COOKIE_PATH)
    return s.ConnectAuthorizeOut(authorization_url=start.url)


@router.post(BASE + "/{connector_key}/token", status_code=201, response_model=s.ConnectionOut)
async def connect_with_token(connector_key: str, body: s.ConnectTokenIn, ctx: Connect, services: ServicesDep,
                             session: SessionDep, meta: MetaDep) -> s.ConnectionOut:
    connector = _connector(connector_key)
    if connector.oauth_provider is not None:
        raise Conflict("This app is connected by signing in, not with a token.", code="oauth_required")
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    try:
        connection = await services.connections.connect_with_token(
            session, connector, workspace_id=ctx.workspace_id, user_id=ctx.user.id, token=body.token,
            entitlements=ent)
    except ConnectorError as err:
        raise _connector_error(err) from err
    await audit.record(session, "integration.connected", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="app_connection", target_id=connection.id,
                       metadata={"app": connector_key, "account": connection.account_label}, meta=meta)
    await session.flush()
    return await _out(session, connection, ctx.user.id)


@router.get("/api/v1/connections/oauth/{provider}/callback", include_in_schema=False)
async def oauth_callback(provider: str, request: Request, services: ServicesDep, session: SessionDep, meta: MetaDep,
                         code: str | None = None, state: str | None = None,
                         error: str | None = None) -> RedirectResponse:
    base = services.settings.app_base_url
    try:
        saved: dict[str, Any] | None = verify_state(services.settings, request.cookies.get(CONNECT_COOKIE, ""))
    except TokenInvalid:
        saved = None
    try:
        workspace_id = uuid.UUID(str((saved or {}).get("w")))
        user_id = uuid.UUID(str((saved or {}).get("u")))
    except ValueError:
        saved = None

    def done(params: dict[str, str]) -> RedirectResponse:
        url = f"{base}/w/{workspace_id}/applications?{urlencode(params)}" if saved else f"{base}/app"
        resp = RedirectResponse(url, status_code=302)
        resp.delete_cookie(CONNECT_COOKIE, path=CONNECT_COOKIE_PATH)
        return resp

    if saved is None or saved.get("k") != "connect" or saved.get("p") != provider:
        return done({"connect_error": "oauth_state_invalid"})
    key = str(saved.get("c"))

    def fail(reason: str) -> RedirectResponse:
        return done({"connect_error": reason, "connector": key})

    if error:
        return fail("oauth_denied")
    if not code or not state or not constant_time_equals(str(saved.get("s")), state):
        return fail("oauth_state_invalid")
    connector = REGISTRY.get(key)
    if connector is None or connector.oauth_provider != provider:
        return fail("connector_not_found")
    # Re-check membership and permission: the person may have been removed while on the consent screen.
    await set_rls_context(session, user_id=user_id, workspace_id=None, keep_user=False)
    row = (await session.execute(
        select(WorkspaceMember.role, User.is_active).join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.user_id == user_id))).first()
    if row is None or not row.is_active or "integrations.connect" not in permissions_for(row.role):
        return fail("forbidden")
    await set_rls_context(session, user_id=user_id, workspace_id=workspace_id)
    ent = await entitlements.for_workspace(session, workspace_id)
    try:
        connection = await services.connections.finish_oauth(
            session, connector, workspace_id=workspace_id, user_id=user_id, code=code,
            code_verifier=str(saved.get("v")), entitlements=ent)
    except ConnectorError as err:
        return fail(err.code)
    except (KeyError, TypeError, ValueError) as exc:  # provider answered with an unexpected payload
        log.warning("connect_unexpected_provider_response", connector=key, error=type(exc).__name__)
        return fail("provider_error")
    await audit.record(session, "integration.connected", workspace_id=workspace_id, actor_user_id=user_id,
                       target_type="app_connection", target_id=connection.id,
                       metadata={"app": key, "account": connection.account_label}, meta=meta)
    return done({"connected": key})


# ---- one connection -------------------------------------------------------------
@router.get(BASE + "/{connection_id}", response_model=s.ConnectionOut)
async def get_connection(connection_id: uuid.UUID, ctx: Read, session: SessionDep) -> s.ConnectionOut:
    return await _out(session, await _get(session, connection_id), ctx.user.id)


@router.delete(BASE + "/{connection_id}", status_code=204)
async def disconnect(connection_id: uuid.UUID, ctx: Read, services: ServicesDep, session: SessionDep,
                     meta: MetaDep) -> Response:
    connection = await _get(session, connection_id)
    if connection.user_id != ctx.user.id:
        ctx.require("integrations.manage")
    meta_data = {"app": connection.connector_key, "account": connection.account_label,
                 "owner": str(connection.user_id)}
    await audit.record(session, "integration.disconnected", workspace_id=ctx.workspace_id,
                       actor_user_id=ctx.user.id, target_type="app_connection", target_id=connection.id,
                       metadata=meta_data, meta=meta)
    await services.connections.disconnect(session, connection)
    return Response(status_code=204)


@router.post(BASE + "/{connection_id}/test", response_model=s.ConnectionTestOut)
async def test_connection(connection_id: uuid.UUID, ctx: Connect, services: ServicesDep,
                          session: SessionDep) -> s.ConnectionTestOut:
    connection = await _own(session, connection_id, ctx)
    err = await services.connections.test(session, connection)
    await session.flush()
    out = await _out(session, connection, ctx.user.id)
    if err is None:
        return s.ConnectionTestOut(ok=True, connection=out)
    return s.ConnectionTestOut(ok=False, connection=out, error=s.GatewayErrorOut(code=err.code, message=err.message))


# ---- actions (tools) ------------------------------------------------------------
@router.get(BASE + "/{connection_id}/tools", response_model=list[s.McpToolOut])
async def list_tools(connection_id: uuid.UUID, ctx: Read, session: SessionDep) -> list[s.McpToolOut]:
    connection = await _get(session, connection_id)
    tools = (await session.execute(select(McpTool).where(
        McpTool.connection_id == connection.id, McpTool.is_available.is_(True)).order_by(McpTool.name))).scalars()
    title = connection_title(REGISTRY.get(connection.connector_key), connection)
    return [tool_out(t, title) for t in tools]


@router.patch(BASE + "/{connection_id}/tools/{tool_id}", response_model=s.McpToolOut)
async def update_tool(connection_id: uuid.UUID, tool_id: uuid.UUID, body: s.McpToolUpdateIn, ctx: Connect,
                      session: SessionDep, meta: MetaDep) -> s.McpToolOut:
    connection = await _own(session, connection_id, ctx)
    tool = await _tool(session, connection, tool_id)
    changes: dict[str, Any] = {}
    if body.policy is not None and body.policy != tool.policy:
        changes["policy"] = {"from": tool.policy, "to": body.policy}
        tool.policy = body.policy
    if body.enabled is not None and body.enabled != tool.enabled:
        tool.enabled = body.enabled
        changes["enabled"] = body.enabled
    if changes:
        await audit.record(session, "integration.tool.updated", workspace_id=ctx.workspace_id,
                           actor_user_id=ctx.user.id, target_type="mcp_tool", target_id=tool.id,
                           metadata={"tool": tool.qualified_name, **changes}, meta=meta)
    await session.flush()
    return tool_out(tool, connection_title(REGISTRY.get(connection.connector_key), connection))


@router.post(BASE + "/{connection_id}/tools/{tool_id}/execute", response_model=s.ExecutionOut,
             responses={202: {"model": s.ExecutionOut, "description": "Waiting for your confirmation"}})
async def execute_tool(connection_id: uuid.UUID, tool_id: uuid.UUID, body: s.ExecuteIn, ctx: Connect,
                       services: ServicesDep, session: SessionDep, meta: MetaDep) -> Any:
    connection = await _own(session, connection_id, ctx)
    tool = await _tool(session, connection, tool_id)
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    execution = await services.mcp.request_execution(
        session, tool=tool, connection=connection, arguments=body.arguments, user_id=ctx.user.id, source="manual",
        entitlements=ent, source_name=connection_title(REGISTRY.get(connection.connector_key), connection))
    if execution.status == "pending_approval":
        await audit.record(session, "mcp.tool.approval_requested", workspace_id=ctx.workspace_id,
                           actor_user_id=ctx.user.id, target_type="mcp_execution", target_id=execution.id,
                           metadata={"tool": tool.qualified_name}, meta=meta)
        await session.flush()
        out = (await executions_out(session, [execution]))[0]
        return JSONResponse(out.model_dump(mode="json"), status_code=202)
    await services.mcp.run(session, execution, tool, connection=connection)
    await record_execution_audit(session, execution, ctx.user.id, meta)
    await session.flush()
    return (await executions_out(session, [execution]))[0]
