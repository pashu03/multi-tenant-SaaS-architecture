"""Workflow Automation API.

* `/api/v1/workspaces/{workspace_id}/workflows…` — owner-only CRUD, versions, import/export, runs.
* `/api/v1/workspaces/{workspace_id}/workflow-runs/{run_id}…` — run detail, cancel, approval decisions.
* `/api/v1/hooks/workflows/{workflow_id}/{token}` — public webhook trigger (the token is the credential).

Workflows are private: a workflow runs with its owner's own connections, so nobody else may see,
edit, run or trigger it.
"""

from __future__ import annotations

import json
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.api import schemas as s
from omnidesk.api.deps import MetaDep, ServicesDep, SessionDep, WorkspaceContext, require
from omnidesk.api.pagination import page_of, paginate
from omnidesk.api.serializers import executions_out, users_by_id
from omnidesk.assistant.service import Caller
from omnidesk.core.db import set_rls_context
from omnidesk.core.errors import BadRequest, Conflict, NotFound, TooManyRequests, Unprocessable
from omnidesk.core.ratelimit import LimitExceeded
from omnidesk.core.security import constant_time_equals, hash_token
from omnidesk.integrations.base import REGISTRY
from omnidesk.models import McpExecution, Workflow, WorkflowRun, WorkflowRunStep, WorkflowVersion
from omnidesk.services import audit
from omnidesk.workflows import manage
from omnidesk.workflows.graph import empty_graph, trigger_config, validate_graph
from omnidesk.workflows.schedule import summary
from omnidesk.workflows.templates import TEMPLATES, get_template

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["workflows"])
hooks = APIRouter(prefix="/api/v1/hooks", tags=["workflows"])
Owner = Annotated[WorkspaceContext, Depends(require("workflows.create"))]

MAX_GRAPH_BYTES = 512 * 1024
MAX_HOOK_BYTES = 256 * 1024


def _caller(ctx: WorkspaceContext) -> Caller:
    return Caller(user_id=ctx.user.id, workspace_id=ctx.workspace_id, permissions=ctx.permissions, meta=None)


async def _tool_keys(services: ServicesDep, session: AsyncSession, ctx: WorkspaceContext) -> set[str]:
    box = await services.assistant.toolbox(session, _caller(ctx))
    return {e.key for e in box.values()}


def _check_size(graph: dict[str, Any]) -> None:
    if len(json.dumps(graph, default=str)) > MAX_GRAPH_BYTES:
        raise Unprocessable("The workflow is too large.", code="workflow_too_large")


async def _get(session: AsyncSession, workflow_id: uuid.UUID, ctx: WorkspaceContext, *,
               lock: bool = False) -> Workflow:
    stmt = select(Workflow).where(Workflow.id == workflow_id, Workflow.owner_id == ctx.user.id)
    if lock:
        stmt = stmt.with_for_update()
    workflow = (await session.execute(stmt)).scalar_one_or_none()
    if workflow is None:
        raise NotFound("Workflow not found.", code="workflow_not_found")
    return workflow


async def _summaries(session: AsyncSession, workflows: list[Workflow],
                     issues: dict[uuid.UUID, list[Any]]) -> list[s.WorkflowSummaryOut]:
    ids = [w.id for w in workflows]
    counts: dict[uuid.UUID, int] = {}
    last: dict[uuid.UUID, WorkflowRun] = {}
    if ids:
        counts = {r[0]: r[1] for r in (await session.execute(
            select(WorkflowRun.workflow_id, func.count()).where(WorkflowRun.workflow_id.in_(ids))
            .group_by(WorkflowRun.workflow_id))).all()}
        latest = (select(WorkflowRun.workflow_id, func.max(WorkflowRun.created_at).label("at"))
                  .where(WorkflowRun.workflow_id.in_(ids)).group_by(WorkflowRun.workflow_id).subquery())
        for run in (await session.execute(select(WorkflowRun).join(
                latest, (latest.c.workflow_id == WorkflowRun.workflow_id) & (latest.c.at == WorkflowRun.created_at))
        )).scalars():
            last[run.workflow_id] = run
    return [s.WorkflowSummaryOut(
        id=w.id, name=w.name, description=w.description, enabled=w.enabled,
        trigger_kind=w.trigger_kind,  # type: ignore[arg-type]
        trigger_summary=summary(trigger_config(w.graph)), next_run_at=w.next_run_at, version=w.version,
        valid=not issues.get(w.id), run_count=counts.get(w.id, 0),
        last_run=s.WorkflowRunBrief(id=last[w.id].id, status=last[w.id].status, created_at=last[w.id].created_at)
        if w.id in last else None,
        last_error=w.last_error, created_at=w.created_at, updated_at=w.updated_at) for w in workflows]


async def _detail(services: ServicesDep, session: AsyncSession, workflow: Workflow,
                  ctx: WorkspaceContext) -> s.WorkflowDetailOut:
    _, issues = validate_graph(workflow.graph, tool_keys=await _tool_keys(services, session, ctx))
    base = (await _summaries(session, [workflow], {workflow.id: issues}))[0]
    return s.WorkflowDetailOut(
        **base.model_dump(), graph=manage.public_graph(workflow.graph),
        issues=[s.WorkflowIssueOut(**i.as_dict()) for i in issues],
        webhook_url=await manage.webhook_url(session, services.secrets, workflow, services.settings.api_base_url))


async def _save_version(session: AsyncSession, workflow: Workflow, user_id: uuid.UUID) -> None:
    session.add(WorkflowVersion(workspace_id=workflow.workspace_id, workflow_id=workflow.id,
                                version=workflow.version, graph=workflow.graph, created_by=user_id))
    await session.flush()


def _invalid(issues: list[Any]) -> Unprocessable:
    return Unprocessable("Fix the workflow's problems first.", code="workflow_invalid",
                         errors=[{"loc": [i.node_id or "workflow", i.field or ""], "msg": i.message, **i.as_dict()}
                                 for i in issues])


async def _create(services: ServicesDep, session: AsyncSession, ctx: WorkspaceContext, *, name: str,
                  description: str, graph: dict[str, Any], meta: Any, action: str) -> s.WorkflowDetailOut:
    _check_size(graph)
    workflow = Workflow(workspace_id=ctx.workspace_id, owner_id=ctx.user.id, name=name, description=description,
                        enabled=False, version=1, graph={}, trigger_kind="manual")
    session.add(workflow)
    await session.flush()
    workflow.graph = await manage.store_graph(session, services.secrets, workflow, graph, None)
    await manage.sync_trigger(session, services.secrets, workflow)
    await _save_version(session, workflow, ctx.user.id)
    await audit.record(session, action, workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="workflow", target_id=workflow.id, metadata={"name": name}, meta=meta)
    return await _detail(services, session, workflow, ctx)


# ---- workflows ------------------------------------------------------------------
@router.get("/workflows", response_model=list[s.WorkflowSummaryOut])
async def list_workflows(ctx: Owner, services: ServicesDep, session: SessionDep) -> list[s.WorkflowSummaryOut]:
    workflows = list((await session.execute(select(Workflow).where(Workflow.owner_id == ctx.user.id)
                                            .order_by(Workflow.updated_at.desc()))).scalars())
    keys = await _tool_keys(services, session, ctx)
    issues = {w.id: validate_graph(w.graph, tool_keys=keys)[1] for w in workflows}
    return await _summaries(session, workflows, issues)


@router.get("/workflows/templates", response_model=list[s.WorkflowTemplateOut])
async def list_templates(ctx: Owner) -> list[s.WorkflowTemplateOut]:
    return [s.WorkflowTemplateOut(**t) for t in TEMPLATES]


@router.get("/workflows/tool-options", response_model=list[s.WorkflowToolOptionOut])
async def tool_options(ctx: Owner, services: ServicesDep, session: SessionDep) -> list[s.WorkflowToolOptionOut]:
    box = await services.assistant.toolbox(session, _caller(ctx))
    out = []
    for entry in sorted(box.values(), key=lambda e: e.key):
        if entry.connection is not None:
            connector = REGISTRY.get(entry.connection.connector_key)
            app = connector.definition.name if connector else entry.connection.connector_key
        else:
            app = entry.source_name
        out.append(s.WorkflowToolOptionOut(
            key=entry.key, title=entry.tool.title or entry.tool.name, app=app,
            description=(entry.tool.description or "")[:300], read_only=entry.read_only,
            needs_approval=entry.tool.policy == "require_approval",
            input_schema=entry.tool.input_schema or {"type": "object", "properties": {}}))
    return out


@router.post("/workflows", status_code=201, response_model=s.WorkflowDetailOut)
async def create_workflow(body: s.WorkflowCreateIn, ctx: Owner, services: ServicesDep, session: SessionDep,
                          meta: MetaDep) -> s.WorkflowDetailOut:
    graph = body.graph
    if body.template_key:
        template = get_template(body.template_key)
        if template is None:
            raise NotFound("Template not found.", code="template_not_found")
        graph = template["graph"]
    return await _create(services, session, ctx, name=body.name, description=body.description,
                         graph=graph or empty_graph(), meta=meta, action="workflow.created")


@router.post("/workflows/import", status_code=201, response_model=s.WorkflowDetailOut)
async def import_workflow(body: s.WorkflowImportIn, ctx: Owner, services: ServicesDep, session: SessionDep,
                          meta: MetaDep) -> s.WorkflowDetailOut:
    doc = body.document
    if doc.get("format") != manage.EXPORT_FORMAT or not isinstance(doc.get("graph"), dict):
        raise BadRequest("This isn't an OmniDesk workflow export.", code="invalid_import")
    name = str(doc.get("name") or "Imported workflow").strip()[:80] or "Imported workflow"
    return await _create(services, session, ctx, name=name, description=str(doc.get("description") or "")[:500],
                         graph=doc["graph"], meta=meta, action="workflow.imported")


@router.get("/workflows/{workflow_id}", response_model=s.WorkflowDetailOut)
async def get_workflow(workflow_id: uuid.UUID, ctx: Owner, services: ServicesDep,
                       session: SessionDep) -> s.WorkflowDetailOut:
    return await _detail(services, session, await _get(session, workflow_id, ctx), ctx)


@router.patch("/workflows/{workflow_id}", response_model=s.WorkflowDetailOut)
async def update_workflow(workflow_id: uuid.UUID, body: s.WorkflowUpdateIn, ctx: Owner, services: ServicesDep,
                          session: SessionDep, meta: MetaDep) -> s.WorkflowDetailOut:
    workflow = await _get(session, workflow_id, ctx, lock=True)
    changes: list[str] = []
    if body.name is not None and body.name != workflow.name:
        workflow.name = body.name
        changes.append("name")
    if body.description is not None and body.description != workflow.description:
        workflow.description = body.description
        changes.append("description")
    if body.graph is not None:
        _check_size(body.graph)
        stored = await manage.store_graph(session, services.secrets, workflow, body.graph, workflow.graph)
        if stored != workflow.graph:
            workflow.graph = stored
            workflow.version += 1
            await _save_version(session, workflow, ctx.user.id)
            changes.append("graph")
    if body.enabled is not None and body.enabled != workflow.enabled:
        if body.enabled:
            _, issues = validate_graph(workflow.graph, tool_keys=await _tool_keys(services, session, ctx))
            if issues:
                raise _invalid(issues)
        workflow.enabled = body.enabled
        workflow.last_error = None
        changes.append("enabled" if body.enabled else "disabled")
    await manage.sync_trigger(session, services.secrets, workflow)
    if changes:
        await audit.record(session, "workflow.updated", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                           target_type="workflow", target_id=workflow.id,
                           metadata={"changes": changes, "version": workflow.version}, meta=meta)
    await session.flush()
    return await _detail(services, session, workflow, ctx)


@router.delete("/workflows/{workflow_id}", status_code=204)
async def delete_workflow(workflow_id: uuid.UUID, ctx: Owner, services: ServicesDep, session: SessionDep,
                          meta: MetaDep) -> Response:
    workflow = await _get(session, workflow_id, ctx, lock=True)
    secrets = set(manage.secret_ids(workflow.graph))
    for graph in (await session.execute(select(WorkflowVersion.graph).where(
            WorkflowVersion.workflow_id == workflow.id))).scalars():
        secrets |= manage.secret_ids(graph)
    webhook_secret = workflow.webhook_secret_id
    await audit.record(session, "workflow.deleted", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="workflow", target_id=workflow.id, metadata={"name": workflow.name}, meta=meta)
    await session.delete(workflow)
    await session.flush()
    for secret_id in secrets | ({webhook_secret} if webhook_secret else set()):
        await services.secrets.delete(session, secret_id)
    return Response(status_code=204)


@router.get("/workflows/{workflow_id}/export")
async def export_workflow(workflow_id: uuid.UUID, ctx: Owner, session: SessionDep) -> Response:
    workflow = await _get(session, workflow_id, ctx)
    name = "".join(c if c.isalnum() else "-" for c in workflow.name.lower()).strip("-") or "workflow"
    return Response(json.dumps(manage.export_document(workflow), indent=2), media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{name}.omnidesk-workflow.json"'})


@router.get("/workflows/{workflow_id}/versions", response_model=list[s.WorkflowVersionOut])
async def list_versions(workflow_id: uuid.UUID, ctx: Owner, session: SessionDep) -> list[s.WorkflowVersionOut]:
    workflow = await _get(session, workflow_id, ctx)
    versions = (await session.execute(select(WorkflowVersion).where(WorkflowVersion.workflow_id == workflow.id)
                                      .order_by(WorkflowVersion.version.desc()))).scalars().all()
    users = await users_by_id(session, [v.created_by for v in versions])
    return [s.WorkflowVersionOut(version=v.version, created_at=v.created_at,
                                 created_by=users.get(v.created_by) if v.created_by else None,
                                 node_count=len(v.graph.get("nodes", []))) for v in versions]


@router.post("/workflows/{workflow_id}/versions/{version}/restore", response_model=s.WorkflowDetailOut)
async def restore_version(workflow_id: uuid.UUID, version: int, ctx: Owner, services: ServicesDep,
                          session: SessionDep, meta: MetaDep) -> s.WorkflowDetailOut:
    workflow = await _get(session, workflow_id, ctx, lock=True)
    old = (await session.execute(select(WorkflowVersion).where(
        WorkflowVersion.workflow_id == workflow.id, WorkflowVersion.version == version))).scalar_one_or_none()
    if old is None:
        raise NotFound("Version not found.", code="version_not_found")
    workflow.graph = old.graph
    workflow.version += 1
    await _save_version(session, workflow, ctx.user.id)
    if workflow.enabled and validate_graph(workflow.graph, tool_keys=await _tool_keys(services, session, ctx))[1]:
        workflow.enabled = False  # a restored version with problems must not keep running on its own
    await manage.sync_trigger(session, services.secrets, workflow)
    await audit.record(session, "workflow.version_restored", workspace_id=ctx.workspace_id,
                       actor_user_id=ctx.user.id, target_type="workflow", target_id=workflow.id,
                       metadata={"from_version": version, "version": workflow.version}, meta=meta)
    return await _detail(services, session, workflow, ctx)


@router.post("/workflows/{workflow_id}/webhook/rotate", response_model=s.WorkflowDetailOut)
async def rotate_webhook(workflow_id: uuid.UUID, ctx: Owner, services: ServicesDep, session: SessionDep,
                         meta: MetaDep) -> s.WorkflowDetailOut:
    workflow = await _get(session, workflow_id, ctx, lock=True)
    if workflow.trigger_kind != "webhook":
        raise Conflict("This workflow isn't started by a webhook.", code="not_webhook")
    await manage.rotate_webhook(session, services.secrets, workflow)
    await audit.record(session, "workflow.webhook_rotated", workspace_id=ctx.workspace_id,
                       actor_user_id=ctx.user.id, target_type="workflow", target_id=workflow.id, meta=meta)
    return await _detail(services, session, workflow, ctx)


# ---- runs ---------------------------------------------------------------------------
def _run_out(run: WorkflowRun, name: str) -> s.WorkflowRunOut:
    error = (s.WorkflowRunErrorOut(code=run.error_code, message=run.error_message, node_id=run.error_node_id)
             if run.error_code else None)
    return s.WorkflowRunOut(id=run.id, workflow_id=run.workflow_id, workflow_name=name, version=run.version,
                            status=run.status, trigger=run.trigger, input=run.input,  # type: ignore[arg-type]
                            output=run.output, error=error, created_at=run.created_at, started_at=run.started_at,
                            finished_at=run.finished_at)


async def _run_detail(session: AsyncSession, run: WorkflowRun, name: str) -> s.WorkflowRunDetailOut:
    steps = (await session.execute(select(WorkflowRunStep).where(WorkflowRunStep.run_id == run.id)
                                   .order_by(WorkflowRunStep.started_at, WorkflowRunStep.id))).scalars().all()
    exec_ids = [st.execution_id for st in steps if st.execution_id]
    executions = {e.id: e for e in (await session.execute(select(McpExecution).where(
        McpExecution.id.in_(exec_ids)))).scalars()} if exec_ids else {}
    outs = {o.id: o for o in await executions_out(session, list(executions.values()))}
    return s.WorkflowRunDetailOut(
        **_run_out(run, name).model_dump(), graph=manage.public_graph(run.graph),
        steps=[s.WorkflowStepOut(
            id=st.id, node_id=st.node_id, node_type=st.node_type, status=st.status,  # type: ignore[arg-type]
            attempt=st.attempt, input=st.input, output=st.output,
            error=s.WorkflowRunErrorOut(code=st.error_code, message=st.error_message) if st.error_code else None,
            waiting_for=st.waiting_for, resume_at=st.resume_at,  # type: ignore[arg-type]
            execution=outs.get(st.execution_id) if st.execution_id else None,
            started_at=st.started_at, finished_at=st.finished_at) for st in steps])


async def _get_run(session: AsyncSession, run_id: uuid.UUID, ctx: WorkspaceContext, *,
                   lock: bool = False) -> tuple[WorkflowRun, str]:
    stmt = (select(WorkflowRun, Workflow.name).join(Workflow, Workflow.id == WorkflowRun.workflow_id)
            .where(WorkflowRun.id == run_id, WorkflowRun.owner_id == ctx.user.id))
    if lock:
        stmt = stmt.with_for_update(of=WorkflowRun)
    row = (await session.execute(stmt)).first()
    if row is None:
        raise NotFound("Run not found.", code="run_not_found")
    return row[0], row[1]


@router.post("/workflows/{workflow_id}/runs", status_code=201, response_model=s.WorkflowRunOut)
async def run_workflow(workflow_id: uuid.UUID, body: s.WorkflowRunIn, ctx: Owner, services: ServicesDep,
                       session: SessionDep, meta: MetaDep) -> s.WorkflowRunOut:
    workflow = await _get(session, workflow_id, ctx)
    _, issues = validate_graph(workflow.graph, tool_keys=await _tool_keys(services, session, ctx))
    if issues:
        raise _invalid(issues)
    run, _ = await services.workflows.start_run(session, workflow, trigger="manual", input_=body.input or {})
    await audit.record(session, "workflow.run_started", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="workflow_run", target_id=run.id, metadata={"workflow": workflow.name}, meta=meta)
    return _run_out(run, workflow.name)


@router.get("/workflows/{workflow_id}/runs", response_model=s.Page[s.WorkflowRunOut])
async def list_runs(workflow_id: uuid.UUID, ctx: Owner, session: SessionDep,
                    limit: Annotated[int, Query(ge=1, le=100)] = 25,
                    cursor: str | None = None) -> s.Page[s.WorkflowRunOut]:
    workflow = await _get(session, workflow_id, ctx)
    stmt = select(WorkflowRun).where(WorkflowRun.workflow_id == workflow.id)
    rows = (await session.execute(paginate(stmt, WorkflowRun, cursor, limit))).scalars().all()
    items, next_cursor = page_of(list(rows), limit)
    return s.Page[s.WorkflowRunOut](items=[_run_out(r, workflow.name) for r in items], next_cursor=next_cursor)


@router.get("/workflow-runs/{run_id}", response_model=s.WorkflowRunDetailOut)
async def get_run(run_id: uuid.UUID, ctx: Owner, session: SessionDep) -> s.WorkflowRunDetailOut:
    run, name = await _get_run(session, run_id, ctx)
    return await _run_detail(session, run, name)


@router.post("/workflow-runs/{run_id}/cancel", response_model=s.WorkflowRunOut)
async def cancel_run(run_id: uuid.UUID, ctx: Owner, services: ServicesDep, session: SessionDep,
                     meta: MetaDep) -> s.WorkflowRunOut:
    run, name = await _get_run(session, run_id, ctx, lock=True)
    if run.status not in ("queued", "running", "waiting"):
        raise Conflict("This run has already finished.", code="not_active")
    await services.workflows.request_cancel(run)
    await audit.record(session, "workflow.run_cancelled", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="workflow_run", target_id=run.id, meta=meta)
    return _run_out(run, name)


async def _decide(run_id: uuid.UUID, step_id: uuid.UUID, approved: bool, ctx: WorkspaceContext,
                  services: ServicesDep, session: AsyncSession, meta: Any) -> s.WorkflowRunDetailOut:
    run, name = await _get_run(session, run_id, ctx, lock=True)
    step = await session.get(WorkflowRunStep, step_id)
    if (step is None or step.run_id != run.id or step.status != "waiting" or step.waiting_for != "approval"
            or run.status not in ("waiting", "running") or run.cancel_requested):
        raise Conflict("This step isn't waiting for approval.", code="not_pending")
    await services.workflows.decide_approval(session, run, step, ctx.user.id, approved)
    await audit.record(session, "workflow.step_approved" if approved else "workflow.step_rejected",
                       workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id, target_type="workflow_run",
                       target_id=run.id, metadata={"node_id": step.node_id}, meta=meta)
    await session.flush()
    return await _run_detail(session, run, name)


@router.post("/workflow-runs/{run_id}/steps/{step_id}/approve", response_model=s.WorkflowRunDetailOut)
async def approve_step(run_id: uuid.UUID, step_id: uuid.UUID, ctx: Owner, services: ServicesDep,
                       session: SessionDep, meta: MetaDep) -> s.WorkflowRunDetailOut:
    return await _decide(run_id, step_id, True, ctx, services, session, meta)


@router.post("/workflow-runs/{run_id}/steps/{step_id}/reject", response_model=s.WorkflowRunDetailOut)
async def reject_step(run_id: uuid.UUID, step_id: uuid.UUID, ctx: Owner, services: ServicesDep,
                      session: SessionDep, meta: MetaDep) -> s.WorkflowRunDetailOut:
    return await _decide(run_id, step_id, False, ctx, services, session, meta)


# ---- public webhook ---------------------------------------------------------------------
@hooks.post("/workflows/{workflow_id}/{token}", status_code=202, response_model=s.WebhookAcceptedOut)
async def webhook(workflow_id: uuid.UUID, token: str, request: Request, services: ServicesDep) -> JSONResponse:
    not_found = NotFound("Workflow not found.", code="workflow_not_found")
    if len(token) > 200:
        raise not_found
    # Cross-tenant lookup by id; the secret token is then checked in constant time.
    async with services.db.system_session() as system:
        row = (await system.execute(select(Workflow.workspace_id, Workflow.owner_id, Workflow.webhook_token_hash,
                                           Workflow.trigger_kind, Workflow.enabled)
                                    .where(Workflow.id == workflow_id))).first()
    if row is None or not row.webhook_token_hash or not constant_time_equals(row.webhook_token_hash,
                                                                            hash_token(token)):
        raise not_found
    if row.trigger_kind != "webhook" or not row.enabled:
        raise Conflict("This workflow is turned off.", code="workflow_disabled")
    try:
        await services.limiter.hit(f"hook:{workflow_id}", 60, 60)
    except LimitExceeded as exc:
        raise TooManyRequests(headers={"Retry-After": str(exc.retry_after)}) from exc
    raw = await request.body()
    if len(raw) > MAX_HOOK_BYTES:
        raise Unprocessable("The webhook body is too large (max 256 KB).", code="payload_too_large")
    try:
        body: Any = json.loads(raw) if raw.strip() else {}
    except ValueError:
        body = raw.decode("utf-8", errors="replace")
    keep = ("content-type", "user-agent", "x-github-event", "x-request-id")
    payload = {"body": body, "query": dict(request.query_params),
               "headers": {k: v for k, v in request.headers.items() if k.lower() in keep}}
    key = request.headers.get("idempotency-key")
    trigger_key = f"webhook:{key[:180]}" if key else None
    async with services.db.app_sessions() as session:
        await set_rls_context(session, user_id=row.owner_id, workspace_id=row.workspace_id)
        workflow = await session.get(Workflow, workflow_id)
        assert workflow is not None
        run, duplicate = await services.workflows.start_run(session, workflow, trigger="webhook", input_=payload,
                                                            trigger_key=trigger_key)
        await session.commit()
    return JSONResponse(s.WebhookAcceptedOut(run_id=run.id, status=run.status, duplicate=duplicate)
                        .model_dump(mode="json"), status_code=202)
