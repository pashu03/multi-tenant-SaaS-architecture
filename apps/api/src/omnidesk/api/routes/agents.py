"""/api/v1/workspaces/{workspace_id}/agents — saved, bounded AI agents and their runs.

* Anyone with `agents.create` (members and up) creates agents; private agents are visible only to their
  creator, shared ones to the whole workspace.
* The creator — or a workspace owner/admin — can edit or delete an agent.
* A run is an assistant conversation bound to the agent. It uses the *runner's* own tools and
  connections, narrowed to the agent's tool keys, so sharing an agent never shares anyone's accounts.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.api import schemas as s
from omnidesk.api.deps import MetaDep, ServicesDep, SessionDep, WorkspaceContext, require
from omnidesk.api.serializers import users_by_id
from omnidesk.assistant.service import AssistantUnavailable, Caller, ToolEntry, agent_visible, sse
from omnidesk.core.errors import Forbidden, NotFound
from omnidesk.integrations.base import REGISTRY
from omnidesk.models import AiAgent, AssistantConversation
from omnidesk.services import audit

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/agents", tags=["agents"])
Member = Annotated[WorkspaceContext, Depends(require("workspace.read"))]
Creator = Annotated[WorkspaceContext, Depends(require("agents.create"))]
SSE_HEADERS = {"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"}


def _caller(ctx: WorkspaceContext, meta: Any = None) -> Caller:
    return Caller(user_id=ctx.user.id, workspace_id=ctx.workspace_id, permissions=ctx.permissions, meta=meta)


def _can_edit(agent: AiAgent, ctx: WorkspaceContext) -> bool:
    return agent.created_by == ctx.user.id or ctx.role in ("owner", "admin")


def _option(entry: ToolEntry) -> s.AgentToolOptionOut:
    if entry.connection is not None:
        connector = REGISTRY.get(entry.connection.connector_key)
        app = connector.definition.name if connector else entry.connection.connector_key
    else:
        app = entry.source_name
    return s.AgentToolOptionOut(key=entry.key, title=entry.tool.title or entry.tool.name, app=app,
                                description=(entry.tool.description or "")[:300], read_only=entry.read_only,
                                needs_approval=entry.tool.policy == "require_approval")


async def _options(services: ServicesDep, session: AsyncSession, ctx: WorkspaceContext) -> dict[str, ToolEntry]:
    box = await services.assistant.toolbox(session, _caller(ctx))
    return {e.key: e for e in box.values()}


async def _out(session: AsyncSession, agents: list[AiAgent], ctx: WorkspaceContext,
               available: set[str]) -> list[s.AgentOut]:
    creators = await users_by_id(session, [a.created_by for a in agents])
    stats: dict[uuid.UUID, tuple[int, Any]] = {}
    if agents:
        rows = (await session.execute(
            select(AssistantConversation.agent_id, func.count(), func.max(AssistantConversation.updated_at))
            .where(AssistantConversation.agent_id.in_([a.id for a in agents]),
                   AssistantConversation.user_id == ctx.user.id)
            .group_by(AssistantConversation.agent_id))).all()
        stats = {r[0]: (r[1], r[2]) for r in rows if r[0] is not None}
    return [s.AgentOut(
        id=a.id, name=a.name, description=a.description, instructions=a.instructions, tools=list(a.tools or []),
        approval_mode=a.approval_mode, max_steps=a.max_steps, visibility=a.visibility,  # type: ignore[arg-type]
        created_by=creators.get(a.created_by) if a.created_by else None, is_mine=a.created_by == ctx.user.id,
        can_edit=_can_edit(a, ctx), missing_tools=[k for k in a.tools or [] if k not in available],
        run_count=stats.get(a.id, (0, None))[0], last_run_at=stats.get(a.id, (0, None))[1],
        created_at=a.created_at, updated_at=a.updated_at) for a in agents]


async def _get(session: AsyncSession, agent_id: uuid.UUID, ctx: WorkspaceContext) -> AiAgent:
    agent = await session.get(AiAgent, agent_id)  # RLS: current workspace only
    if agent is None or not agent_visible(agent, ctx.user.id):
        raise NotFound("Agent not found.", code="agent_not_found")
    return agent


def _apply(agent: AiAgent, body: s.AgentIn | s.AgentPatchIn) -> list[str]:
    fields = body.model_dump(exclude_unset=True)
    for key, value in fields.items():
        setattr(agent, key, list(dict.fromkeys(value)) if key == "tools" else value)
    return sorted(fields)


# ---- agents ------------------------------------------------------------------------------
@router.get("/tool-options", response_model=list[s.AgentToolOptionOut])
async def tool_options(ctx: Member, services: ServicesDep, session: SessionDep) -> list[s.AgentToolOptionOut]:
    """The tools *you* could give an agent: your connected apps' actions and the workspace's MCP tools."""
    return [_option(e) for e in (await _options(services, session, ctx)).values()]


@router.get("", response_model=list[s.AgentOut])
async def list_agents(ctx: Member, services: ServicesDep, session: SessionDep) -> list[s.AgentOut]:
    rows = (await session.execute(select(AiAgent).where(
        or_(AiAgent.visibility == "workspace", AiAgent.created_by == ctx.user.id))
        .order_by(AiAgent.updated_at.desc()))).scalars().all()
    return await _out(session, list(rows), ctx, set(await _options(services, session, ctx)))


@router.post("", status_code=201, response_model=s.AgentOut)
async def create_agent(body: s.AgentIn, ctx: Creator, services: ServicesDep, session: SessionDep,
                       meta: MetaDep) -> s.AgentOut:
    agent = AiAgent(workspace_id=ctx.workspace_id, created_by=ctx.user.id, tools=[])
    _apply(agent, body)
    session.add(agent)
    await session.flush()
    await audit.record(session, "agent.created", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="ai_agent", target_id=agent.id,
                       metadata={"name": agent.name, "tools": len(agent.tools), "visibility": agent.visibility},
                       meta=meta)
    return (await _out(session, [agent], ctx, set(await _options(services, session, ctx))))[0]


@router.get("/{agent_id}", response_model=s.AgentOut)
async def get_agent(agent_id: uuid.UUID, ctx: Member, services: ServicesDep, session: SessionDep) -> s.AgentOut:
    agent = await _get(session, agent_id, ctx)
    return (await _out(session, [agent], ctx, set(await _options(services, session, ctx))))[0]


@router.patch("/{agent_id}", response_model=s.AgentOut)
async def update_agent(agent_id: uuid.UUID, body: s.AgentPatchIn, ctx: Member, services: ServicesDep,
                       session: SessionDep, meta: MetaDep) -> s.AgentOut:
    agent = await _get(session, agent_id, ctx)
    if not _can_edit(agent, ctx):
        raise Forbidden("Only the agent's creator or a workspace admin can change it.", code="forbidden")
    changed = _apply(agent, body)
    await session.flush()
    await audit.record(session, "agent.updated", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="ai_agent", target_id=agent.id, metadata={"fields": changed}, meta=meta)
    return (await _out(session, [agent], ctx, set(await _options(services, session, ctx))))[0]


@router.delete("/{agent_id}", status_code=204)
async def delete_agent(agent_id: uuid.UUID, ctx: Member, session: SessionDep, meta: MetaDep) -> Response:
    agent = await _get(session, agent_id, ctx)
    if not _can_edit(agent, ctx):
        raise Forbidden("Only the agent's creator or a workspace admin can delete it.", code="forbidden")
    await audit.record(session, "agent.deleted", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="ai_agent", target_id=agent.id, metadata={"name": agent.name}, meta=meta)
    await session.delete(agent)
    return Response(status_code=204)


# ---- runs ------------------------------------------------------------------------------------
@router.get("/{agent_id}/runs", response_model=list[s.ConversationOut])
async def list_runs(agent_id: uuid.UUID, ctx: Member, session: SessionDep) -> list[s.ConversationOut]:
    """Your runs of this agent (runs are personal, like conversations)."""
    await _get(session, agent_id, ctx)
    rows = (await session.execute(select(AssistantConversation).where(
        AssistantConversation.agent_id == agent_id, AssistantConversation.user_id == ctx.user.id)
        .order_by(AssistantConversation.updated_at.desc()).limit(100))).scalars().all()
    return [s.ConversationOut(id=c.id, title=c.title, status=c.status,  # type: ignore[arg-type]
                              created_at=c.created_at, updated_at=c.updated_at) for c in rows]


@router.post("/{agent_id}/runs")
async def start_run(agent_id: uuid.UUID, body: s.SendMessageIn, ctx: Member, services: ServicesDep,
                    session: SessionDep, meta: MetaDep) -> StreamingResponse:
    """Start a run: streams a `run` event with the conversation id, then the usual assistant events.
    Follow-ups and approvals use the assistant conversation endpoints."""
    if not services.assistant.enabled:
        raise AssistantUnavailable()
    agent = await _get(session, agent_id, ctx)
    conv = AssistantConversation(workspace_id=ctx.workspace_id, user_id=ctx.user.id, agent_id=agent.id,
                                 title="New conversation", status="idle", pending={})
    session.add(conv)
    await audit.record(session, "agent.run_started", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="ai_agent", target_id=agent.id, metadata={"name": agent.name}, meta=meta)
    await session.commit()  # the run's own sessions must see the conversation
    caller = _caller(ctx, meta)
    await services.assistant.begin_message(caller, conv.id, body.text)

    async def events() -> AsyncIterator[str]:
        yield sse("run", {"conversation_id": str(conv.id), "agent_id": str(agent.id)})
        async for event in services.assistant.stream(caller, conv.id):
            yield event

    return StreamingResponse(events(), media_type="text/event-stream", headers=SSE_HEADERS)
