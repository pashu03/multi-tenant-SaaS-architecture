"""/api/v1/workspaces/{workspace_id}/assistant — the AI Command Center (personal conversations)."""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import select

from omnidesk.api import schemas as s
from omnidesk.api.deps import MetaDep, ServicesDep, SessionDep, WorkspaceContext, require
from omnidesk.api.serializers import executions_out
from omnidesk.api.visibility import visible_executions
from omnidesk.assistant.service import AssistantUnavailable, Caller
from omnidesk.core.errors import NotFound
from omnidesk.models import AssistantConversation, AssistantMessage, McpExecution
from omnidesk.services import entitlements

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/assistant", tags=["assistant"])
Member = Annotated[WorkspaceContext, Depends(require("workspace.read"))]

SSE_HEADERS = {"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"}


def _caller(ctx: WorkspaceContext, meta: Any) -> Caller:
    return Caller(user_id=ctx.user.id, workspace_id=ctx.workspace_id, permissions=ctx.permissions, meta=meta)


async def _mine(session: SessionDep, ctx: WorkspaceContext, conversation_id: uuid.UUID) -> AssistantConversation:
    stmt = select(AssistantConversation).where(AssistantConversation.id == conversation_id,
                                               AssistantConversation.user_id == ctx.user.id)
    conv = (await session.execute(stmt)).scalar_one_or_none()
    if conv is None:
        raise NotFound("Conversation not found.", code="conversation_not_found")
    return conv


def _summary(conv: AssistantConversation) -> s.ConversationOut:
    return s.ConversationOut(id=conv.id, title=conv.title, status=conv.status,  # type: ignore[arg-type]
                             created_at=conv.created_at, updated_at=conv.updated_at)


@router.get("/status", response_model=s.AssistantStatusOut)
async def assistant_status(ctx: Member, services: ServicesDep, session: SessionDep) -> s.AssistantStatusOut:
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    box = await services.assistant.toolbox(session, _caller(ctx, None)) if services.assistant.enabled else {}
    return s.AssistantStatusOut(
        enabled=services.assistant.enabled, model=services.assistant.model,
        credits_used=await services.assistant.credits_used(session, ctx.workspace_id),
        credits_limit=ent.limit("ai_credits_monthly"),
        tools=[s.AssistantToolOut(name=e.tool.qualified_name, title=e.tool.title or e.tool.name, source=e.source_name,
                                  needs_approval=e.tool.policy == "require_approval") for e in box.values()])


@router.get("/conversations", response_model=list[s.ConversationOut])
async def list_conversations(ctx: Member, session: SessionDep) -> list[s.ConversationOut]:
    rows = (await session.execute(select(AssistantConversation).where(
        AssistantConversation.user_id == ctx.user.id, AssistantConversation.agent_id.is_(None))
        .order_by(AssistantConversation.updated_at.desc())
        .limit(100))).scalars().all()
    return [_summary(c) for c in rows]


@router.post("/conversations", status_code=201, response_model=s.ConversationOut)
async def create_conversation(ctx: Member, session: SessionDep) -> s.ConversationOut:
    conv = AssistantConversation(workspace_id=ctx.workspace_id, user_id=ctx.user.id, title="New conversation",
                                 status="idle", pending={})
    session.add(conv)
    await session.flush()
    return _summary(conv)


@router.get("/conversations/{conversation_id}", response_model=s.ConversationDetailOut)
async def get_conversation(conversation_id: uuid.UUID, ctx: Member, session: SessionDep) -> s.ConversationDetailOut:
    conv = await _mine(session, ctx, conversation_id)
    rows = (await session.execute(select(AssistantMessage).where(
        AssistantMessage.conversation_id == conv.id).order_by(AssistantMessage.seq))).scalars().all()
    calls: dict[str, dict[str, Any]] = {}
    for m in rows:
        if m.kind == "tool_results":
            calls.update(m.meta.get("calls") or {})
    calls.update(conv.pending or {})
    ids = [uuid.UUID(c["execution_id"]) for c in calls.values() if c.get("execution_id")]
    executions = {str(e.id): e for e in (await session.execute(select(McpExecution).where(
        McpExecution.id.in_(ids), visible_executions(ctx)))).scalars()} if ids else {}
    outs = {str(o.id): o for o in await executions_out(session, list(executions.values()))}

    messages: list[s.ChatMessageOut] = []
    for m in rows:
        if m.kind == "tool_results":
            continue  # shown inline on the assistant turn that made the calls
        parts: list[s.ChatPartOut] = []
        for block in m.content:
            kind = block.get("type")
            if kind == "text" and block.get("text"):
                parts.append(s.ChatPartOut(type="text", text=block["text"]))
            elif kind == "tool_use":
                call = calls.get(block["id"], {})
                parts.append(s.ChatPartOut(
                    type="tool_call", tool_use_id=block["id"], name=block.get("name"), title=call.get("title"),
                    source=call.get("source"), arguments=block.get("input"), status=call.get("status"),
                    error=call.get("error"), execution=outs.get(str(call.get("execution_id")))))
        if parts:
            messages.append(s.ChatMessageOut(id=m.id, role=m.role, parts=parts,  # type: ignore[arg-type]
                                             created_at=m.created_at))
    return s.ConversationDetailOut(**_summary(conv).model_dump(), messages=messages)


@router.patch("/conversations/{conversation_id}", response_model=s.ConversationOut)
async def rename_conversation(conversation_id: uuid.UUID, body: s.RenameConversationIn, ctx: Member,
                              session: SessionDep) -> s.ConversationOut:
    conv = await _mine(session, ctx, conversation_id)
    conv.title = body.title
    await session.flush()
    return _summary(conv)


@router.delete("/conversations/{conversation_id}", status_code=204)
async def delete_conversation(conversation_id: uuid.UUID, ctx: Member, session: SessionDep) -> Response:
    await session.delete(await _mine(session, ctx, conversation_id))
    return Response(status_code=204)


@router.post("/conversations/{conversation_id}/messages")
async def send_message(conversation_id: uuid.UUID, body: s.SendMessageIn, ctx: Member, services: ServicesDep,
                       meta: MetaDep) -> StreamingResponse:
    """Stream the assistant's answer as Server-Sent Events (text, tool_call, tool_result,
    approval_required, error, done). Validation errors are returned as normal JSON problems."""
    if not services.assistant.enabled:
        raise AssistantUnavailable()
    caller = _caller(ctx, meta)
    await services.assistant.begin_message(caller, conversation_id, body.text)
    return StreamingResponse(services.assistant.stream(caller, conversation_id), media_type="text/event-stream",
                             headers=SSE_HEADERS)


@router.post("/conversations/{conversation_id}/continue")
async def continue_conversation(conversation_id: uuid.UUID, ctx: Member, services: ServicesDep,
                                meta: MetaDep) -> StreamingResponse:
    """Resume after every pending action was approved or rejected."""
    caller = _caller(ctx, meta)
    await services.assistant.begin_continue(caller, conversation_id)
    return StreamingResponse(services.assistant.stream(caller, conversation_id), media_type="text/event-stream",
                             headers=SSE_HEADERS)

