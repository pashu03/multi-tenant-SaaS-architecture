"""Super Admin panel and support access.

Platform administrators see aggregate metrics and workspace/user *metadata* only. Looking at a workspace's
diagnostics requires a support-access grant that a workspace owner approved, which expires on its own
and can be revoked; every request, decision and view is written to that workspace's audit log, where the
owner can see it.
"""

from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.api import schemas as s
from omnidesk.api.deps import MetaDep, PlatformAdminDep, ServicesDep, SessionDep, WorkspaceContext, require
from omnidesk.api.pagination import page_of, paginate
from omnidesk.api.serializers import audit_logs_out, users_by_id
from omnidesk.core.errors import Conflict, Forbidden, NotFound
from omnidesk.core.security import utcnow
from omnidesk.models import (
    AppConnection,
    AuditLog,
    KnowledgeDocument,
    McpExecution,
    McpServer,
    Subscription,
    SupportAccessGrant,
    User,
    Workflow,
    WorkflowRun,
    Workspace,
    WorkspaceMember,
)
from omnidesk.services import audit
from omnidesk.services.analytics import platform_overview
from omnidesk.services.auth import revoke_all_sessions

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])
workspace_support = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/support-access", tags=["admin"])

WorkspaceAdmin = Annotated[WorkspaceContext, Depends(require("workspace.update"))]


# ---- helpers ---------------------------------------------------------------------------------
def _grant_status(grant: SupportAccessGrant) -> str:
    if grant.status == "approved" and grant.expires_at is not None and grant.expires_at <= utcnow():
        return "expired"
    return grant.status


async def _grants_out(session: AsyncSession, grants: list[SupportAccessGrant],
                      names: dict[uuid.UUID, str] | None = None) -> list[s.SupportGrantOut]:
    users = await users_by_id(session, [g.admin_user_id for g in grants] + [g.decided_by for g in grants])
    out = []
    for g in grants:
        status = _grant_status(g)
        out.append(s.SupportGrantOut(
            id=g.id, workspace_id=g.workspace_id, workspace_name=(names or {}).get(g.workspace_id),
            admin=users.get(g.admin_user_id) if g.admin_user_id else None, reason=g.reason, hours=g.hours,
            status=status, requested_at=g.requested_at,  # type: ignore[arg-type]
            decided_by=users.get(g.decided_by) if g.decided_by else None, decided_at=g.decided_at,
            expires_at=g.expires_at, active=status == "approved"))
    return out


async def _owners(system: AsyncSession, workspace_ids: list[uuid.UUID]) -> dict[uuid.UUID, s.UserRef]:
    if not workspace_ids:
        return {}
    rows = (await system.execute(
        select(WorkspaceMember.workspace_id, User.id, User.email, User.full_name)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id.in_(workspace_ids), WorkspaceMember.role == "owner")
        .order_by(WorkspaceMember.created_at))).all()
    out: dict[uuid.UUID, s.UserRef] = {}
    for ws_id, uid, email, name in rows:
        out.setdefault(ws_id, s.UserRef(id=uid, email=email, full_name=name))
    return out


def _workspace_query() -> Any:
    members = (select(func.count()).select_from(WorkspaceMember)
               .where(WorkspaceMember.workspace_id == Workspace.id).scalar_subquery())
    return (select(Workspace, Subscription, members.label("members"))
            .join(Subscription, Subscription.workspace_id == Workspace.id))


def _workspace_out(workspace: Workspace, sub: Subscription, members: int,
                   owner: s.UserRef | None) -> dict[str, Any]:
    stripe = bool(sub.stripe_subscription_id) and sub.status in ("active", "trialing", "past_due", "incomplete")
    return {"id": workspace.id, "name": workspace.name, "type": workspace.type, "plan_key": sub.plan_key,
            "subscription_status": sub.status, "managed_by": "stripe" if stripe else "internal",
            "members": int(members), "owner": owner, "created_at": workspace.created_at}


async def _workspace(system: AsyncSession, workspace_id: uuid.UUID) -> tuple[Workspace, Subscription, int]:
    row = (await system.execute(_workspace_query().where(Workspace.id == workspace_id))).one_or_none()
    if row is None:
        raise NotFound("Workspace not found.")
    return row[0], row[1], int(row[2])


# ---- overview ----------------------------------------------------------------------------------
@router.get("/overview", response_model=s.AdminOverviewOut)
async def overview(auth: PlatformAdminDep, services: ServicesDep) -> s.AdminOverviewOut:
    settings = services.settings
    async with services.db.system_session() as system:
        data = await platform_overview(system)
    data["system"] = {"environment": settings.app_env, "email_mode": settings.email_mode,
                      "stripe_enabled": services.billing.enabled, "ai_enabled": services.assistant.enabled,
                      "ai_model": settings.ai_model if services.assistant.enabled else None,
                      "background_runner": settings.workflow_runner_enabled,
                      "rate_limiter": services.limiter.backend}
    return s.AdminOverviewOut(**data)


# ---- workspaces --------------------------------------------------------------------------------
@router.get("/workspaces", response_model=s.Page[s.AdminWorkspaceOut])
async def list_workspaces(auth: PlatformAdminDep, services: ServicesDep,
                          q: Annotated[str | None, Query(max_length=100)] = None,
                          plan: Annotated[str | None, Query(max_length=32)] = None,
                          cursor: str | None = None,
                          limit: Annotated[int, Query(ge=1, le=100)] = 50) -> s.Page[s.AdminWorkspaceOut]:
    async with services.db.system_session() as system:
        stmt = _workspace_query()
        if q:
            owner_match = select(WorkspaceMember.workspace_id).join(User, User.id == WorkspaceMember.user_id).where(
                WorkspaceMember.role == "owner", User.email.ilike(f"%{q}%"))
            stmt = stmt.where(or_(Workspace.name.ilike(f"%{q}%"), Workspace.slug.ilike(f"%{q}%"),
                                  Workspace.id.in_(owner_match)))
        if plan:
            stmt = stmt.where(Subscription.plan_key == plan)
        rows = (await system.execute(paginate(stmt, Workspace, cursor, limit))).all()
        page, next_cursor = page_of([r[0] for r in rows], limit)
        by_id = {r[0].id: r for r in rows}
        owners = await _owners(system, [w.id for w in page])
        items = [s.AdminWorkspaceOut(**_workspace_out(w, by_id[w.id][1], by_id[w.id][2], owners.get(w.id)))
                 for w in page]
    return s.Page(items=items, next_cursor=next_cursor)


@router.get("/workspaces/{workspace_id}", response_model=s.AdminWorkspaceDetailOut)
async def workspace_detail(workspace_id: uuid.UUID, auth: PlatformAdminDep,
                           services: ServicesDep) -> s.AdminWorkspaceDetailOut:
    async with services.db.system_session() as system:
        workspace, sub, members = await _workspace(system, workspace_id)
        owners = await _owners(system, [workspace_id])

        async def count(model: Any, *where: Any) -> int:
            return int((await system.execute(select(func.count()).select_from(model).where(
                model.workspace_id == workspace_id, *where))).scalar_one())

        counts = {"mcp_servers": await count(McpServer), "connected_apps": await count(AppConnection),
                  "workflows": await count(Workflow), "knowledge_documents": await count(KnowledgeDocument),
                  "tool_executions_30d": await count(McpExecution,
                                                     McpExecution.created_at >= utcnow() - timedelta(days=30)),
                  "workflow_runs_30d": await count(WorkflowRun,
                                                   WorkflowRun.created_at >= utcnow() - timedelta(days=30))}
        grants = (await system.execute(select(SupportAccessGrant).where(
            SupportAccessGrant.workspace_id == workspace_id)
            .order_by(SupportAccessGrant.requested_at.desc()).limit(20))).scalars().all()
        return s.AdminWorkspaceDetailOut(
            **_workspace_out(workspace, sub, members, owners.get(workspace_id)), counts=counts,
            support_grants=await _grants_out(system, list(grants)))


@router.post("/workspaces/{workspace_id}/plan", response_model=s.AdminWorkspaceDetailOut)
async def assign_plan(workspace_id: uuid.UUID, body: s.AdminPlanIn, auth: PlatformAdminDep,
                      services: ServicesDep) -> s.AdminWorkspaceDetailOut:
    async with services.db.system_session() as system:
        await _workspace(system, workspace_id)
        await services.billing.assign_plan(system, workspace_id=workspace_id, plan_key=body.plan_key,
                                           admin=auth.user, reason=body.reason)
    return await workspace_detail(workspace_id, auth, services)


# ---- users -------------------------------------------------------------------------------------
@router.get("/users", response_model=s.Page[s.AdminUserOut])
async def list_users(auth: PlatformAdminDep, services: ServicesDep,
                     q: Annotated[str | None, Query(max_length=100)] = None,
                     status: Annotated[str | None, Query(pattern="^(active|suspended|admin|unverified)$")] = None,
                     cursor: str | None = None,
                     limit: Annotated[int, Query(ge=1, le=100)] = 50) -> s.Page[s.AdminUserOut]:
    async with services.db.system_session() as system:
        memberships = (select(func.count()).select_from(WorkspaceMember)
                       .where(WorkspaceMember.user_id == User.id).scalar_subquery())
        stmt = select(User, memberships.label("workspaces"))
        if q:
            stmt = stmt.where(or_(User.email.ilike(f"%{q}%"), User.full_name.ilike(f"%{q}%")))
        if status == "active":
            stmt = stmt.where(User.is_active.is_(True))
        elif status == "suspended":
            stmt = stmt.where(User.is_active.is_(False))
        elif status == "admin":
            stmt = stmt.where(User.is_platform_admin.is_(True))
        elif status == "unverified":
            stmt = stmt.where(User.email_verified_at.is_(None))
        rows = (await system.execute(paginate(stmt, User, cursor, limit))).all()
        page, next_cursor = page_of([r[0] for r in rows], limit)
        counts = {r[0].id: int(r[1]) for r in rows}
        items = [s.AdminUserOut(id=u.id, email=u.email, full_name=u.full_name, is_active=u.is_active,
                                is_platform_admin=u.is_platform_admin, email_verified=u.email_verified_at is not None,
                                workspaces=counts[u.id], last_login_at=u.last_login_at, created_at=u.created_at)
                 for u in page]
    return s.Page(items=items, next_cursor=next_cursor)


async def _set_active(user_id: uuid.UUID, body: s.AdminReasonIn, auth: Any, services: Any, meta: Any,
                      active: bool) -> s.AdminUserOut:
    if user_id == auth.user.id:
        raise Conflict("You cannot suspend your own account.", code="self_action")
    async with services.db.system_session() as system:
        user = await system.get(User, user_id)
        if user is None:
            raise NotFound("User not found.")
        if user.is_platform_admin and not active:
            raise Conflict("Remove platform-admin rights before suspending an administrator.", code="target_is_admin")
        user.is_active = active
        if not active:
            await revoke_all_sessions(system, user.id, reason="suspended")
        await audit.record(system, "admin.user_suspended" if not active else "admin.user_reactivated",
                           actor_user_id=auth.user.id, target_type="user", target_id=user.id,
                           metadata={"reason": body.reason, "email": user.email}, meta=meta)
        workspaces = int((await system.execute(select(func.count()).select_from(WorkspaceMember).where(
            WorkspaceMember.user_id == user.id))).scalar_one())
        return s.AdminUserOut(id=user.id, email=user.email, full_name=user.full_name, is_active=user.is_active,
                              is_platform_admin=user.is_platform_admin,
                              email_verified=user.email_verified_at is not None, workspaces=workspaces,
                              last_login_at=user.last_login_at, created_at=user.created_at)


@router.post("/users/{user_id}/suspend", response_model=s.AdminUserOut)
async def suspend_user(user_id: uuid.UUID, body: s.AdminReasonIn, auth: PlatformAdminDep, services: ServicesDep,
                       meta: MetaDep) -> s.AdminUserOut:
    return await _set_active(user_id, body, auth, services, meta, active=False)


@router.post("/users/{user_id}/reactivate", response_model=s.AdminUserOut)
async def reactivate_user(user_id: uuid.UUID, body: s.AdminReasonIn, auth: PlatformAdminDep, services: ServicesDep,
                          meta: MetaDep) -> s.AdminUserOut:
    return await _set_active(user_id, body, auth, services, meta, active=True)


# ---- platform audit trail -------------------------------------------------------------------------
ADMIN_ACTIONS = or_(AuditLog.action.like("admin.%"), AuditLog.action.like("support.%"),
                    AuditLog.action == "billing.plan_assigned")


@router.get("/audit", response_model=s.Page[s.AuditLogOut])
async def admin_audit(auth: PlatformAdminDep, services: ServicesDep, cursor: str | None = None,
                      limit: Annotated[int, Query(ge=1, le=100)] = 50) -> s.Page[s.AuditLogOut]:
    async with services.db.system_session() as system:
        rows = (await system.execute(paginate(select(AuditLog).where(ADMIN_ACTIONS), AuditLog, cursor,
                                              limit))).scalars().all()
        page, next_cursor = page_of(list(rows), limit)
        return s.Page(items=await audit_logs_out(system, page), next_cursor=next_cursor)


# ---- support access: administrator side ----------------------------------------------------------
@router.get("/support-access", response_model=list[s.SupportGrantOut])
async def my_grants(auth: PlatformAdminDep, services: ServicesDep) -> list[s.SupportGrantOut]:
    async with services.db.system_session() as system:
        grants = (await system.execute(select(SupportAccessGrant).where(
            SupportAccessGrant.admin_user_id == auth.user.id)
            .order_by(SupportAccessGrant.requested_at.desc()).limit(50))).scalars().all()
        names = dict((await system.execute(select(Workspace.id, Workspace.name).where(
            Workspace.id.in_({g.workspace_id for g in grants})))).all()) if grants else {}
        return await _grants_out(system, list(grants), names)


@router.post("/workspaces/{workspace_id}/support-access", status_code=201, response_model=s.SupportGrantOut)
async def request_access(workspace_id: uuid.UUID, body: s.SupportRequestIn, auth: PlatformAdminDep,
                         services: ServicesDep, meta: MetaDep) -> s.SupportGrantOut:
    async with services.db.system_session() as system:
        workspace, _, _ = await _workspace(system, workspace_id)
        open_grants = (await system.execute(select(SupportAccessGrant).where(
            SupportAccessGrant.workspace_id == workspace_id, SupportAccessGrant.admin_user_id == auth.user.id,
            SupportAccessGrant.status.in_(("requested", "approved"))))).scalars().all()
        if any(_grant_status(g) in ("requested", "approved") for g in open_grants):
            raise Conflict("You already have an open or active request for this workspace.", code="grant_exists")
        grant = SupportAccessGrant(workspace_id=workspace_id, admin_user_id=auth.user.id, reason=body.reason,
                                   hours=body.hours, status="requested")
        system.add(grant)
        await system.flush()
        await audit.record(system, "support.requested", workspace_id=workspace_id, actor_user_id=auth.user.id,
                           target_type="support_access", target_id=grant.id,
                           metadata={"reason": body.reason, "hours": body.hours}, meta=meta)
        owners = (await system.execute(select(WorkspaceMember.user_id).where(
            WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.role == "owner"))).scalars().all()
        for owner_id in owners:
            await services.notifier.notify(
                system, workspace_id=workspace_id, user_id=owner_id, kind="support_access",
                title=f"OmniDesk support is asking to view “{workspace.name}” diagnostics"[:200],
                body=f"{auth.user.full_name} ({auth.user.email}) asks for {body.hours} h of read-only access to "
                     f"integration health and error logs. Reason: {body.reason}",
                link=f"/w/{workspace_id}/settings?tab=support")
        return (await _grants_out(system, [grant], {workspace_id: workspace.name}))[0]


@router.get("/workspaces/{workspace_id}/diagnostics", response_model=s.DiagnosticsOut)
async def diagnostics(workspace_id: uuid.UUID, auth: PlatformAdminDep, services: ServicesDep,
                      meta: MetaDep) -> s.DiagnosticsOut:
    async with services.db.system_session() as system:
        grant = (await system.execute(select(SupportAccessGrant).where(
            SupportAccessGrant.workspace_id == workspace_id, SupportAccessGrant.admin_user_id == auth.user.id,
            SupportAccessGrant.status == "approved", SupportAccessGrant.expires_at > utcnow())
            .order_by(SupportAccessGrant.expires_at.desc()).limit(1))).scalar_one_or_none()
        if grant is None or grant.expires_at is None:
            raise Forbidden("A workspace owner must approve a support-access request first.",
                            code="support_access_required")
        since = utcnow() - timedelta(days=7)
        servers = (await system.execute(select(McpServer).where(McpServer.workspace_id == workspace_id)
                                        .order_by(McpServer.name))).scalars().all()
        executions = (await system.execute(select(McpExecution).where(
            McpExecution.workspace_id == workspace_id, McpExecution.status == "failed",
            McpExecution.created_at >= since).order_by(McpExecution.created_at.desc()).limit(25))).scalars().all()
        runs = (await system.execute(select(WorkflowRun, Workflow.name).join(
            Workflow, Workflow.id == WorkflowRun.workflow_id).where(
            WorkflowRun.workspace_id == workspace_id, WorkflowRun.status == "failed",
            WorkflowRun.created_at >= since).order_by(WorkflowRun.created_at.desc()).limit(25))).all()
        documents = (await system.execute(select(KnowledgeDocument).where(
            KnowledgeDocument.workspace_id == workspace_id, KnowledgeDocument.status == "failed")
            .order_by(KnowledgeDocument.updated_at.desc()).limit(25))).scalars().all()
        connections = (await system.execute(select(AppConnection.connector_key, AppConnection.status,
                                                   AppConnection.last_error, AppConnection.last_used_at).where(
            AppConnection.workspace_id == workspace_id))).all()
        await audit.record(system, "support.viewed", workspace_id=workspace_id, actor_user_id=auth.user.id,
                           target_type="support_access", target_id=grant.id, metadata={"view": "diagnostics"},
                           meta=meta)
        return s.DiagnosticsOut(
            workspace_id=workspace_id, expires_at=grant.expires_at,
            mcp_servers=[{"name": sv.name, "status": sv.status, "enabled": sv.enabled, "transport": sv.transport,
                          "last_checked_at": sv.last_checked_at, "last_error": (sv.last_error or "")[:300] or None,
                          "consecutive_failures": sv.consecutive_failures} for sv in servers],
            failed_executions=[{"created_at": e.created_at, "server": e.server_name, "tool": e.tool_name,
                                "source": e.source, "error_code": e.error_code,
                                "error_message": (e.error_message or "")[:300] or None,
                                "duration_ms": e.duration_ms} for e in executions],
            failed_workflow_runs=[{"created_at": r.created_at, "workflow": name, "trigger": r.trigger,
                                   "error_code": r.error_code, "error_node_id": r.error_node_id,
                                   "error_message": (r.error_message or "")[:300] or None} for r, name in runs],
            failed_documents=[{"updated_at": d.updated_at, "source_type": d.source_type, "mime_type": d.mime_type,
                               "error": (d.error or "")[:300] or None} for d in documents],
            integrations=[{"connector": key, "status": status, "last_error": (err or "")[:300] or None,
                           "last_used_at": used} for key, status, err, used in connections],
        )


# ---- support access: workspace owner side ----------------------------------------------------------
@workspace_support.get("", response_model=list[s.SupportGrantOut])
async def workspace_grants(ctx: WorkspaceAdmin, session: SessionDep) -> list[s.SupportGrantOut]:
    grants = (await session.execute(select(SupportAccessGrant).order_by(
        SupportAccessGrant.requested_at.desc()).limit(50))).scalars().all()
    return await _grants_out(session, list(grants))


async def _decide(grant_id: uuid.UUID, ctx: WorkspaceContext, session: AsyncSession, meta: Any,
                  action: str) -> s.SupportGrantOut:
    if ctx.role != "owner":
        raise Forbidden("Only workspace owners can decide on support access.", code="owner_only")
    grant = await session.get(SupportAccessGrant, grant_id)
    if grant is None:
        raise NotFound("Support-access request not found.")
    status = _grant_status(grant)
    if action in ("approve", "deny") and status != "requested":
        raise Conflict("This request was already decided.", code="already_decided")
    if action == "revoke" and status != "approved":
        raise Conflict("Only active access can be revoked.", code="not_active")
    now = utcnow()
    grant.status = {"approve": "approved", "deny": "denied", "revoke": "revoked"}[action]
    grant.decided_by, grant.decided_at = ctx.user.id, now
    if action == "approve":
        grant.expires_at = now + timedelta(hours=grant.hours)
    elif action == "revoke":
        grant.expires_at = now
    await session.flush()
    await audit.record(session, f"support.{grant.status}", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="support_access", target_id=grant.id, meta=meta)
    return (await _grants_out(session, [grant]))[0]


@workspace_support.post("/{grant_id}/approve", response_model=s.SupportGrantOut)
async def approve_grant(grant_id: uuid.UUID, ctx: WorkspaceAdmin, session: SessionDep,
                        meta: MetaDep) -> s.SupportGrantOut:
    return await _decide(grant_id, ctx, session, meta, "approve")


@workspace_support.post("/{grant_id}/deny", response_model=s.SupportGrantOut)
async def deny_grant(grant_id: uuid.UUID, ctx: WorkspaceAdmin, session: SessionDep,
                     meta: MetaDep) -> s.SupportGrantOut:
    return await _decide(grant_id, ctx, session, meta, "deny")


@workspace_support.post("/{grant_id}/revoke", response_model=s.SupportGrantOut)
async def revoke_grant(grant_id: uuid.UUID, ctx: WorkspaceAdmin, session: SessionDep,
                       meta: MetaDep) -> s.SupportGrantOut:
    return await _decide(grant_id, ctx, session, meta, "revoke")
