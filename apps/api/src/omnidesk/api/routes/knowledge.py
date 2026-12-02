"""Knowledge Base & Universal Search API.

Documents are workspace data under RLS; each is private to its uploader or shared with the workspace.
Every read, search and Ask filters by what the caller may see.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile
from sqlalchemy import cast, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.types import Text

from omnidesk.api import schemas as s
from omnidesk.api.deps import MetaDep, ServicesDep, SessionDep, WorkspaceContext, require
from omnidesk.api.serializers import users_by_id
from omnidesk.assistant.llm import ProviderError
from omnidesk.assistant.service import Caller, agent_visible
from omnidesk.core.errors import AppError, Forbidden, NotFound
from omnidesk.models import (
    AiAgent,
    AssistantConversation,
    AssistantMessage,
    KnowledgeChunk,
    KnowledgeDocument,
    McpExecution,
    McpServer,
    McpTool,
    SearchHistory,
    Workflow,
)
from omnidesk.services import audit, entitlements

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["knowledge"])
Member = Annotated[WorkspaceContext, Depends(require("workspace.read"))]
Creator = Annotated[WorkspaceContext, Depends(require("knowledge.create"))]

APP_SEARCHES = (("gmail", "search_emails", "Gmail"), ("google_drive", "search_files", "Google Drive"))


def _visible(ctx: WorkspaceContext) -> Any:
    return or_(KnowledgeDocument.visibility == "workspace", KnowledgeDocument.owner_id == ctx.user.id)


async def _outs(session: AsyncSession, docs: list[KnowledgeDocument], ctx: WorkspaceContext,
                ) -> list[s.KnowledgeDocumentOut]:
    owners = await users_by_id(session, [d.owner_id for d in docs])
    return [s.KnowledgeDocumentOut(
        id=d.id, title=d.title, source_type=d.source_type, filename=d.filename,  # type: ignore[arg-type]
        mime_type=d.mime_type, size_bytes=d.size_bytes, source_url=d.source_url,
        visibility=d.visibility, ai_allowed=d.ai_allowed, status=d.status,  # type: ignore[arg-type]
        error=d.error, chunk_count=d.chunk_count, char_count=d.char_count, semantic=d.embedded,
        owner=owners.get(d.owner_id) if d.owner_id else None, is_mine=d.owner_id == ctx.user.id,
        created_at=d.created_at, updated_at=d.updated_at) for d in docs]


async def _get(session: AsyncSession, doc_id: uuid.UUID, ctx: WorkspaceContext, *, edit: bool = False,
               ) -> KnowledgeDocument:
    doc = (await session.execute(select(KnowledgeDocument).where(
        KnowledgeDocument.id == doc_id, _visible(ctx)))).scalar_one_or_none()
    if doc is None:
        raise NotFound("Document not found.", code="document_not_found")
    if edit and doc.owner_id != ctx.user.id and ctx.role not in ("owner", "admin"):
        raise Forbidden("Only the person who added this document or a workspace admin can change it.",
                        code="forbidden")
    return doc


async def _created(session: AsyncSession, doc: KnowledgeDocument, ctx: WorkspaceContext, meta: Any,
                   ) -> s.KnowledgeDocumentOut:
    await audit.record(session, "knowledge.document_added", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="knowledge_document", target_id=doc.id,
                       metadata={"title": doc.title, "source": doc.source_type}, meta=meta)
    await session.flush()
    return (await _outs(session, [doc], ctx))[0]


# ---- documents ----------------------------------------------------------------------
@router.get("/knowledge/documents", response_model=list[s.KnowledgeDocumentOut])
async def list_documents(ctx: Member, session: SessionDep, q: str | None = None,
                         status: str | None = None) -> list[s.KnowledgeDocumentOut]:
    stmt = select(KnowledgeDocument).where(_visible(ctx))
    if q:
        stmt = stmt.where(KnowledgeDocument.title.ilike(f"%{q.strip()[:100]}%"))
    if status:
        stmt = stmt.where(KnowledgeDocument.status == status[:16])
    docs = list((await session.execute(stmt.order_by(KnowledgeDocument.created_at.desc()))).scalars())
    return await _outs(session, docs, ctx)


@router.post("/knowledge/documents", status_code=201, response_model=s.KnowledgeDocumentOut)
async def upload_document(ctx: Creator, services: ServicesDep, session: SessionDep, meta: MetaDep,
                          file: Annotated[UploadFile, File()],
                          title: Annotated[str | None, Form(max_length=200)] = None,
                          visibility: Annotated[s.Visibility, Form()] = "private",
                          ai_allowed: Annotated[bool, Form()] = True) -> s.KnowledgeDocumentOut:
    limit = services.settings.knowledge_max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    doc = await services.knowledge.add_file(session, workspace_id=ctx.workspace_id, user_id=ctx.user.id,
                                            filename=file.filename or "file", data=data, title=title,
                                            visibility=visibility, ai_allowed=ai_allowed)
    return await _created(session, doc, ctx, meta)


@router.post("/knowledge/documents/url", status_code=201, response_model=s.KnowledgeDocumentOut)
async def import_url(body: s.KnowledgeUrlIn, ctx: Creator, services: ServicesDep, session: SessionDep,
                     meta: MetaDep) -> s.KnowledgeDocumentOut:
    doc = await services.knowledge.add_url(session, workspace_id=ctx.workspace_id, user_id=ctx.user.id, url=body.url,
                                           title=body.title, visibility=body.visibility, ai_allowed=body.ai_allowed)
    return await _created(session, doc, ctx, meta)


@router.post("/knowledge/documents/text", status_code=201, response_model=s.KnowledgeDocumentOut)
async def add_text(body: s.KnowledgeTextIn, ctx: Creator, services: ServicesDep, session: SessionDep,
                   meta: MetaDep) -> s.KnowledgeDocumentOut:
    doc = await services.knowledge.add_text(session, workspace_id=ctx.workspace_id, user_id=ctx.user.id,
                                            title=body.title, text=body.text, visibility=body.visibility,
                                            ai_allowed=body.ai_allowed)
    return await _created(session, doc, ctx, meta)


@router.get("/knowledge/documents/{doc_id}", response_model=s.KnowledgeDocumentDetailOut)
async def get_document(doc_id: uuid.UUID, ctx: Member, session: SessionDep) -> s.KnowledgeDocumentDetailOut:
    doc = await _get(session, doc_id, ctx)
    chunks = (await session.execute(select(KnowledgeChunk).where(KnowledgeChunk.document_id == doc.id)
                                    .order_by(KnowledgeChunk.ordinal).limit(200))).scalars().all()
    base = (await _outs(session, [doc], ctx))[0]
    return s.KnowledgeDocumentDetailOut(**base.model_dump(), chunks=[
        s.KnowledgeChunkOut(id=c.id, ordinal=c.ordinal, location=c.location, text=c.text) for c in chunks])


@router.patch("/knowledge/documents/{doc_id}", response_model=s.KnowledgeDocumentOut)
async def update_document(doc_id: uuid.UUID, body: s.KnowledgeUpdateIn, ctx: Member, services: ServicesDep,
                          session: SessionDep, meta: MetaDep) -> s.KnowledgeDocumentOut:
    doc = await _get(session, doc_id, ctx, edit=True)
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if "title" in changes:
        doc.title = body.title  # type: ignore[assignment]
    if "visibility" in changes:
        doc.visibility = body.visibility  # type: ignore[assignment]
    if "ai_allowed" in changes and body.ai_allowed != doc.ai_allowed:
        await services.knowledge.set_ai_allowed(session, doc, bool(body.ai_allowed))
    await audit.record(session, "knowledge.document_updated", workspace_id=ctx.workspace_id,
                       actor_user_id=ctx.user.id, target_type="knowledge_document", target_id=doc.id,
                       metadata={"fields": sorted(changes)}, meta=meta)
    await session.flush()
    return (await _outs(session, [doc], ctx))[0]


@router.delete("/knowledge/documents/{doc_id}", status_code=204)
async def delete_document(doc_id: uuid.UUID, ctx: Member, services: ServicesDep, session: SessionDep,
                          meta: MetaDep) -> Response:
    doc = await _get(session, doc_id, ctx, edit=True)
    await audit.record(session, "knowledge.document_deleted", workspace_id=ctx.workspace_id,
                       actor_user_id=ctx.user.id, target_type="knowledge_document", target_id=doc.id,
                       metadata={"title": doc.title}, meta=meta)
    await services.knowledge.remove(session, doc)
    return Response(status_code=204)


@router.get("/knowledge/documents/{doc_id}/download")
async def download_document(doc_id: uuid.UUID, ctx: Member, services: ServicesDep, session: SessionDep) -> Response:
    doc = await _get(session, doc_id, ctx)
    if doc.source_type != "file" or not doc.storage_key:
        raise NotFound("This document has no original file.", code="no_file")
    data = await services.store.get(doc.storage_key)
    name = (doc.filename or "document").replace('"', "")
    return Response(data, media_type="application/octet-stream",
                    headers={"Content-Disposition": f'attachment; filename="{name}"',
                             "X-Content-Type-Options": "nosniff"})


# ---- search & ask ----------------------------------------------------------------------
@router.post("/knowledge/search", response_model=s.KnowledgeSearchOut)
async def search_knowledge(body: s.KnowledgeSearchIn, ctx: Member, services: ServicesDep,
                           session: SessionDep) -> s.KnowledgeSearchOut:
    hits, semantic = await services.knowledge.search(session, user_id=ctx.user.id, query=body.query,
                                                     limit=body.limit, document_ids=body.document_ids)
    return s.KnowledgeSearchOut(hits=[s.SearchHitOut(**h.as_dict()) for h in hits], semantic=semantic)


@router.post("/knowledge/ask", response_model=s.KnowledgeAskOut)
async def ask_knowledge(body: s.KnowledgeAskIn, ctx: Member, services: ServicesDep, session: SessionDep,
                        meta: MetaDep) -> s.KnowledgeAskOut:
    try:
        result = await services.knowledge.ask(session, workspace_id=ctx.workspace_id, user_id=ctx.user.id,
                                              question=body.question, document_ids=body.document_ids)
    except ProviderError as err:
        raise AppError(err.message, code=err.code, status=503) from err
    return s.KnowledgeAskOut(**result)


def _excerpt(text: str, needle: str, size: int = 180) -> str:
    flat = " ".join(text.split())
    at = flat.lower().find(needle.lower())
    if at < 0:
        return flat[:size]
    start = max(0, at - size // 3)
    return ("…" if start else "") + flat[start:start + size] + ("…" if start + size < len(flat) else "")


async def _app_search(services: ServicesDep, session: AsyncSession, ctx: WorkspaceContext, query: str,
                      ) -> list[s.AppSearchOut]:
    caller = Caller(user_id=ctx.user.id, workspace_id=ctx.workspace_id, permissions=ctx.permissions, meta=None)
    box = {e.key: e for e in (await services.assistant.toolbox(session, caller)).values()}
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    results: list[s.AppSearchOut] = []
    for connector, action, label in APP_SEARCHES:
        entry = box.get(f"app:{connector}/{action}")
        if entry is None:
            results.append(s.AppSearchOut(app=label, status="not_connected"))
            continue
        arguments: dict[str, Any] = {"query": query[:200], "max_results": 5}
        try:
            execution = await services.mcp.request_execution(
                session, tool=entry.tool, connection=entry.connection, server=entry.server, arguments=arguments,
                user_id=ctx.user.id, source="search", entitlements=ent, source_name=entry.source_name)
        except AppError as err:
            results.append(s.AppSearchOut(app=label, status="error", error=err.detail))
            continue
        if execution.status == "pending_approval":  # never wait on a person from a search box
            execution.status, execution.error_code = "rejected", "search_requires_approval"
            results.append(s.AppSearchOut(app=label, status="error",
                                          error="This app's search action requires approval, so it was skipped."))
            continue
        await services.mcp.run(session, execution, entry.tool, server=entry.server, connection=entry.connection)
        results.append(_app_items(label, execution))
    return results


def _app_items(label: str, execution: McpExecution) -> s.AppSearchOut:
    if execution.status != "succeeded":
        return s.AppSearchOut(app=label, status="error", error=execution.error_message or "The search failed.")
    data = (execution.result or {}).get("structured_content") or {}
    items: list[s.AppSearchItemOut] = []
    for m in data.get("messages") or []:
        thread = m.get("thread_id")
        items.append(s.AppSearchItemOut(
            title=m.get("subject") or "(no subject)", snippet=f"{m.get('from') or ''} — {m.get('snippet') or ''}",
            date=m.get("date"), url=f"https://mail.google.com/mail/u/0/#all/{thread}" if thread else None))
    for f in data.get("files") or []:
        items.append(s.AppSearchItemOut(title=f.get("name") or "(untitled)", snippet=f.get("mime_type") or "",
                                        date=f.get("modified_at"), url=f.get("url")))
    return s.AppSearchOut(app=label, status="ok", items=items[:5])


@router.get("/search", response_model=s.UniversalSearchOut)
async def universal_search(ctx: Member, services: ServicesDep, session: SessionDep,
                           q: Annotated[str, Query(min_length=1, max_length=200)],
                           types: str | None = None, apps: bool = False) -> s.UniversalSearchOut:
    query = q.strip()
    wanted = {t.strip() for t in (types or "knowledge,conversations,agents,workflows,tools").split(",")}
    like = f"%{query[:100]}%"
    out = s.UniversalSearchOut(query=query, knowledge=[], conversations=[], agents=[], workflows=[], tools=[],
                               apps=[])
    if "knowledge" in wanted:
        hits, _ = await services.knowledge.search(session, user_id=ctx.user.id, query=query, limit=8)
        out.knowledge = [s.SearchHitOut(**h.as_dict()) for h in hits]
    if "conversations" in wanted:
        matching = (select(AssistantMessage.conversation_id, func.min(cast(AssistantMessage.content, Text))
                           .label("body"))
                    .where(cast(AssistantMessage.content, Text).ilike(like), AssistantMessage.kind == "text")
                    .group_by(AssistantMessage.conversation_id).subquery())
        rows = (await session.execute(
            select(AssistantConversation, matching.c.body).outerjoin(
                matching, matching.c.conversation_id == AssistantConversation.id)
            .where(AssistantConversation.user_id == ctx.user.id,
                   or_(AssistantConversation.title.ilike(like), matching.c.body.is_not(None)))
            .order_by(AssistantConversation.updated_at.desc()).limit(8))).all()
        out.conversations = [s.SearchConversationOut(id=c.id, title=c.title, updated_at=c.updated_at,
                                                     snippet=_excerpt(body or c.title, query)) for c, body in rows]
    if "agents" in wanted:
        agents = (await session.execute(select(AiAgent).where(
            or_(AiAgent.name.ilike(like), AiAgent.description.ilike(like))).limit(20))).scalars().all()
        out.agents = [s.SearchAgentOut(id=a.id, name=a.name, description=a.description)
                      for a in agents if agent_visible(a, ctx.user.id)][:8]
    if "workflows" in wanted:
        flows = (await session.execute(select(Workflow).where(
            Workflow.owner_id == ctx.user.id, or_(Workflow.name.ilike(like), Workflow.description.ilike(like)))
            .limit(8))).scalars().all()
        out.workflows = [s.SearchWorkflowOut(id=w.id, name=w.name, description=w.description, enabled=w.enabled)
                         for w in flows]
    if "tools" in wanted and "mcp.read" in ctx.permissions:
        rows2 = (await session.execute(select(McpTool, McpServer.name).join(
            McpServer, McpServer.id == McpTool.server_id).where(
            or_(McpTool.qualified_name.ilike(like), McpTool.title.ilike(like), McpTool.description.ilike(like)))
            .limit(8))).all()
        out.tools = [s.SearchToolOut(id=t.id, qualified_name=t.qualified_name, title=t.title or t.name, source=name)
                     for t, name in rows2]
    if apps:
        out.apps = await _app_search(services, session, ctx, query)
    session.add(SearchHistory(workspace_id=ctx.workspace_id, user_id=ctx.user.id, kind="search",
                              query=query[:500], meta={"apps": apps}))
    return out


@router.get("/search/history", response_model=list[s.SearchHistoryOut])
async def search_history(ctx: Member, session: SessionDep) -> list[s.SearchHistoryOut]:
    rows = (await session.execute(select(SearchHistory).where(SearchHistory.user_id == ctx.user.id)
                                  .order_by(SearchHistory.created_at.desc()).limit(20))).scalars().all()
    return [s.SearchHistoryOut(id=r.id, query=r.query, kind=r.kind, created_at=r.created_at)  # type: ignore[arg-type]
            for r in rows]


@router.delete("/search/history", status_code=204)
async def clear_history(ctx: Member, session: SessionDep) -> Response:
    await session.execute(delete(SearchHistory).where(SearchHistory.user_id == ctx.user.id))
    return Response(status_code=204)
