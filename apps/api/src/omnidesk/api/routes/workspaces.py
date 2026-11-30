"""/api/v1/workspaces — workspaces, overview, members, invitations and audit logs."""

from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError

from omnidesk.api import schemas as s
from omnidesk.api.deps import (
    MetaDep,
    ServicesDep,
    SessionDep,
    VerifiedAuthDep,
    WorkspaceContext,
    WorkspaceDep,
    require,
)
from omnidesk.api.pagination import page_of, paginate
from omnidesk.api.serializers import audit_logs_out, executions_out, invitations_out
from omnidesk.api.visibility import visible_executions
from omnidesk.core.db import set_rls_context
from omnidesk.core.email import deliver, invitation_email
from omnidesk.core.errors import Conflict, Forbidden, NotFound, Unprocessable
from omnidesk.core.security import hash_token, utcnow
from omnidesk.models import (
    AppConnection,
    AuditLog,
    Invitation,
    McpExecution,
    McpServer,
    McpTool,
    User,
    Workspace,
    WorkspaceMember,
)
from omnidesk.services import audit, entitlements
from omnidesk.services import workspaces as ws_service
from omnidesk.tenancy import can_assign_role, permissions_for

router = APIRouter(prefix="/api/v1", tags=["workspaces"])


async def _workspace_out(session: SessionDep, workspace: Workspace, role: str) -> s.WorkspaceOut:
    ent = await entitlements.for_workspace(session, workspace.id)
    return s.WorkspaceOut(
        id=workspace.id, name=workspace.name, slug=workspace.slug, type=workspace.type,  # type: ignore[arg-type]
        role=role, plan=s.PlanRef(key=ent.plan_key, name=ent.plan_name),  # type: ignore[arg-type]
        member_count=await ws_service.member_count(session, workspace.id), created_at=workspace.created_at,
    )


async def _detail(session: SessionDep, ctx: WorkspaceContext) -> s.WorkspaceDetailOut:
    base = await _workspace_out(session, ctx.workspace, ctx.role)
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    servers = int((await session.execute(select(func.count()).select_from(McpServer))).scalar_one())
    return s.WorkspaceDetailOut(
        **base.model_dump(), permissions=sorted(ctx.permissions), limits=ent.limits, features=list(ent.features),
        usage={"mcp_servers": servers, "members": base.member_count},
    )


@router.get("/workspaces", response_model=list[s.WorkspaceOut])
async def list_workspaces(auth: VerifiedAuthDep, session: SessionDep) -> list[s.WorkspaceOut]:
    rows = (await session.execute(
        select(Workspace, WorkspaceMember.role).join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == auth.user.id)
        .order_by(Workspace.type.desc(), Workspace.created_at)  # personal first
    )).all()
    out = []
    for workspace, role in rows:
        await set_rls_context(session, user_id=auth.user.id, workspace_id=workspace.id)
        out.append(await _workspace_out(session, workspace, role))
    return out


@router.post("/workspaces", status_code=201, response_model=s.WorkspaceDetailOut)
async def create_workspace(body: s.CreateWorkspaceIn, auth: VerifiedAuthDep, services: ServicesDep,
                           session: SessionDep, meta: MetaDep) -> s.WorkspaceDetailOut:
    personal = await ws_service.personal_workspace_id(session, auth.user.id)
    if personal is not None:
        await set_rls_context(session, user_id=auth.user.id, workspace_id=personal)
        ent = await entitlements.for_workspace(session, personal)
        owned = await ws_service.owned_team_workspace_count(session, auth.user.id)
        ent.ensure_within("workspaces", owned + 1, label="workspaces (including your personal workspace)")
    workspace = await ws_service.create_workspace(session, user=auth.user, name=body.name, type_="team",
                                                  plan_key=services.settings.default_plan_key)
    await audit.record(session, "workspace.created", workspace_id=workspace.id, actor_user_id=auth.user.id,
                       target_type="workspace", target_id=workspace.id, metadata={"type": "team"}, meta=meta)
    ctx = WorkspaceContext(auth=auth, workspace=workspace, role="owner", permissions=permissions_for("owner"))
    return await _detail(session, ctx)


@router.get("/workspaces/{workspace_id}", response_model=s.WorkspaceDetailOut)
async def get_workspace(ctx: Annotated[WorkspaceContext, Depends(require("workspace.read"))],
                        session: SessionDep) -> s.WorkspaceDetailOut:
    return await _detail(session, ctx)


@router.patch("/workspaces/{workspace_id}", response_model=s.WorkspaceDetailOut)
async def update_workspace(body: s.UpdateWorkspaceIn,
                           ctx: Annotated[WorkspaceContext, Depends(require("workspace.update"))],
                           session: SessionDep, meta: MetaDep) -> s.WorkspaceDetailOut:
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    for field, value in changes.items():
        setattr(ctx.workspace, field, value)
    try:
        async with session.begin_nested():
            await session.flush()
    except IntegrityError as exc:
        raise Conflict("That workspace URL is already taken.", code="slug_taken") from exc
    await audit.record(session, "workspace.updated", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="workspace", target_id=ctx.workspace_id, metadata={"fields": sorted(changes)},
                       meta=meta)
    return await _detail(session, ctx)


@router.delete("/workspaces/{workspace_id}", status_code=204)
async def delete_workspace(body: s.DeleteWorkspaceIn,
                           ctx: Annotated[WorkspaceContext, Depends(require("workspace.delete"))],
                           session: SessionDep, meta: MetaDep) -> Response:
    if ctx.workspace.type == "personal":
        raise Conflict("Your personal workspace cannot be deleted.", code="personal_workspace")
    if body.confirm != ctx.workspace.slug:
        raise Unprocessable("Type the workspace URL slug to confirm.", code="confirmation_mismatch")
    await audit.record(session, "workspace.deleted", actor_user_id=ctx.user.id, target_type="workspace",
                       target_id=ctx.workspace_id, metadata={"name": ctx.workspace.name}, meta=meta)
    await session.execute(delete(Workspace).where(Workspace.id == ctx.workspace_id))
    return Response(status_code=204)


@router.get("/workspaces/{workspace_id}/overview", response_model=s.OverviewOut)
async def overview(ctx: Annotated[WorkspaceContext, Depends(require("workspace.read"))],
                   session: SessionDep) -> s.OverviewOut:
    since = utcnow() - timedelta(hours=24)
    day_start = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    server_stats = (await session.execute(select(
        func.count(), func.count().filter(McpServer.status == "healthy"),
        func.count().filter(McpServer.status.in_(("unhealthy", "degraded"))),
    ).select_from(McpServer))).one()
    tool_stats = (await session.execute(select(
        func.count(), func.count().filter(McpTool.enabled.is_(True)),
        func.count().filter(McpTool.review_state == "changed"),
    ).select_from(McpTool).where(McpTool.server_id.is_not(None)))).one()
    visible = visible_executions(ctx)
    exec_stats = (await session.execute(select(
        func.count().filter(McpExecution.created_at >= since),
        func.count().filter(McpExecution.created_at >= since, McpExecution.status == "failed"),
        func.count().filter(McpExecution.status == "pending_approval"),
        func.count().filter(McpExecution.created_at >= day_start),
    ).select_from(McpExecution).where(visible))).one()
    recent = (await session.execute(
        select(McpExecution).where(visible).order_by(McpExecution.created_at.desc()).limit(5))).scalars().all()
    app_stats = (await session.execute(select(
        func.count(), func.count().filter(AppConnection.user_id == ctx.user.id),
        func.count().filter(AppConnection.user_id == ctx.user.id, AppConnection.status == "expired"),
    ).select_from(AppConnection))).one()
    activity: list[s.AuditLogOut] = []
    if "audit.read" in ctx.permissions:
        logs = (await session.execute(
            select(AuditLog).where(AuditLog.workspace_id == ctx.workspace_id)
            .order_by(AuditLog.created_at.desc()).limit(8))).scalars().all()
        activity = await audit_logs_out(session, list(logs))
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    return s.OverviewOut(
        mcp={"servers": server_stats[0], "healthy": server_stats[1], "unhealthy": server_stats[2],
             "tools_total": tool_stats[0], "tools_enabled": tool_stats[1], "tools_needing_review": tool_stats[2]},
        executions={"last_24h": exec_stats[0], "failed_24h": exec_stats[1], "pending_approvals": exec_stats[2]},
        apps={"connected": app_stats[0], "mine": app_stats[1], "mine_expired": app_stats[2]},
        recent_executions=await executions_out(session, list(recent)),
        recent_activity=activity,
        members=await ws_service.member_count(session, ctx.workspace_id),
        plan=s.PlanRef(key=ent.plan_key, name=ent.plan_name),
        usage={"tool_executions_today": exec_stats[3]},
    )


# ---- members ----------------------------------------------------------------
async def _members(session: SessionDep, workspace_id: uuid.UUID) -> list[s.MemberOut]:
    rows = (await session.execute(
        select(WorkspaceMember, User).join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id == workspace_id).order_by(WorkspaceMember.created_at)
    )).all()
    return [s.MemberOut(user_id=u.id, email=u.email, full_name=u.full_name, avatar_url=u.avatar_url,
                        role=m.role, joined_at=m.created_at) for m, u in rows]


@router.get("/workspaces/{workspace_id}/members", response_model=list[s.MemberOut])
async def list_members(ctx: Annotated[WorkspaceContext, Depends(require("members.read"))],
                       session: SessionDep) -> list[s.MemberOut]:
    return await _members(session, ctx.workspace_id)


@router.patch("/workspaces/{workspace_id}/members/{user_id}", response_model=s.MemberOut)
async def update_member(user_id: uuid.UUID, body: s.UpdateMemberIn,
                        ctx: Annotated[WorkspaceContext, Depends(require("members.manage"))],
                        session: SessionDep, meta: MetaDep) -> s.MemberOut:
    member = await session.get(WorkspaceMember, (ctx.workspace_id, user_id))
    if member is None:
        raise NotFound("Member not found.", code="member_not_found")
    if not can_assign_role(ctx.role, member.role, body.role):
        raise Forbidden("Only an owner can change an owner or grant ownership.", code="forbidden")
    if member.role == "owner" and body.role != "owner" and await ws_service.owner_count(session, ctx.workspace_id) <= 1:
        raise Conflict("A workspace must keep at least one owner.", code="last_owner")
    if ctx.workspace.type == "personal" and body.role == "owner" and member.user_id != ctx.user.id:
        raise Conflict("Personal workspaces have a single owner.", code="personal_workspace")
    previous, member.role = member.role, body.role
    await audit.record(session, "member.role_changed", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="user", target_id=user_id, metadata={"from": previous, "to": body.role}, meta=meta)
    await session.flush()
    return next(m for m in await _members(session, ctx.workspace_id) if m.user_id == user_id)


@router.delete("/workspaces/{workspace_id}/members/{user_id}", status_code=204)
async def remove_member(user_id: uuid.UUID, ctx: WorkspaceDep, services: ServicesDep, session: SessionDep,
                        meta: MetaDep) -> Response:
    leaving = user_id == ctx.user.id
    if not leaving:
        ctx.require("members.manage")
    member = await session.get(WorkspaceMember, (ctx.workspace_id, user_id))
    if member is None:
        raise NotFound("Member not found.", code="member_not_found")
    if not leaving and not can_assign_role(ctx.role, member.role, "viewer"):
        raise Forbidden("Only an owner can remove an owner.", code="forbidden")
    if member.role == "owner" and await ws_service.owner_count(session, ctx.workspace_id) <= 1:
        raise Conflict("A workspace must keep at least one owner. Transfer ownership first.", code="last_owner")
    # Their personal app connections (tokens for their own Gmail, GitHub, …) leave with them.
    for connection in (await session.execute(
            select(AppConnection).where(AppConnection.user_id == user_id))).scalars().all():
        await services.connections.disconnect(session, connection)
    await session.delete(member)
    await audit.record(session, "member.left" if leaving else "member.removed", workspace_id=ctx.workspace_id,
                       actor_user_id=ctx.user.id, target_type="user", target_id=user_id, meta=meta)
    return Response(status_code=204)


# ---- invitations ----------------------------------------------------------
@router.get("/workspaces/{workspace_id}/invitations", response_model=list[s.InvitationOut])
async def list_invitations(ctx: Annotated[WorkspaceContext, Depends(require("members.invite"))],
                           session: SessionDep) -> list[s.InvitationOut]:
    rows = (await session.execute(
        select(Invitation).where(Invitation.accepted_at.is_(None), Invitation.expires_at > utcnow())
        .order_by(Invitation.created_at.desc())
    )).scalars().all()
    return await invitations_out(session, list(rows))


@router.post("/workspaces/{workspace_id}/invitations", status_code=201, response_model=s.InvitationOut)
async def create_invitation(body: s.CreateInvitationIn,
                            ctx: Annotated[WorkspaceContext, Depends(require("members.invite"))],
                            services: ServicesDep, session: SessionDep, meta: MetaDep,
                            tasks: BackgroundTasks) -> s.InvitationOut:
    if ctx.workspace.type == "personal":
        raise Conflict("Create a team workspace to collaborate with others.", code="personal_workspace")
    if body.role == "admin" and ctx.role != "owner":
        raise Forbidden("Only owners can invite admins.", code="forbidden")
    email = body.email.lower()
    existing_member = (await session.execute(
        select(WorkspaceMember).join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id == ctx.workspace_id, User.email == email)
    )).scalar_one_or_none()
    if existing_member is not None:
        raise Conflict("This person is already a member.", code="already_member")
    pending = int((await session.execute(select(func.count()).select_from(Invitation).where(
        Invitation.accepted_at.is_(None), Invitation.expires_at > utcnow()))).scalar_one())
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    ent.ensure_within("members_per_workspace", await ws_service.member_count(session, ctx.workspace_id) + pending,
                      label="members per workspace")
    # Replace any stale invitation for the same address.
    await session.execute(delete(Invitation).where(Invitation.email == email, Invitation.accepted_at.is_(None)))
    invitation, token = ws_service.new_invitation(ctx.workspace_id, email, body.role, ctx.user.id,
                                                  services.settings.invitation_ttl)
    session.add(invitation)
    await session.flush()
    await audit.record(session, "member.invited", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="invitation", target_id=invitation.id,
                       metadata={"email": email, "role": body.role}, meta=meta)
    url = f"{services.settings.app_base_url}/invite/{quote(token)}"
    tasks.add_task(deliver, services.email,
                   invitation_email(email, ctx.user.full_name, ctx.workspace.name, body.role, url))
    return (await invitations_out(session, [invitation]))[0]


@router.delete("/workspaces/{workspace_id}/invitations/{invitation_id}", status_code=204)
async def revoke_invitation(invitation_id: uuid.UUID,
                            ctx: Annotated[WorkspaceContext, Depends(require("members.invite"))],
                            session: SessionDep, meta: MetaDep) -> Response:
    invitation = await session.get(Invitation, invitation_id)
    if invitation is None or invitation.accepted_at is not None:
        raise NotFound("Invitation not found.", code="invitation_not_found")
    await session.delete(invitation)
    await audit.record(session, "member.invitation_revoked", workspace_id=ctx.workspace_id,
                       actor_user_id=ctx.user.id, target_type="invitation", target_id=invitation_id, meta=meta)
    return Response(status_code=204)


async def _invitation_by_token(services: ServicesDep, token: str) -> tuple[Invitation, Workspace, str | None]:
    # Cross-tenant lookup by an unguessable token: uses the system session, returns only this invitation.
    async with services.db.system_session() as system:
        row = (await system.execute(
            select(Invitation, Workspace, User.full_name)
            .join(Workspace, Workspace.id == Invitation.workspace_id)
            .outerjoin(User, User.id == Invitation.invited_by)
            .where(Invitation.token_hash == hash_token(token))
        )).first()
    if row is None:
        raise NotFound("This invitation is invalid.", code="invitation_not_found")
    invitation, workspace, inviter = row
    if invitation.accepted_at is not None or invitation.expires_at <= utcnow():
        raise NotFound("This invitation has expired or was already used.", code="invitation_not_found")
    return invitation, workspace, inviter


@router.get("/invitations/{token}", response_model=s.InvitationPreviewOut)
async def preview_invitation(token: str, services: ServicesDep) -> s.InvitationPreviewOut:
    invitation, workspace, inviter = await _invitation_by_token(services, token)
    return s.InvitationPreviewOut(workspace_name=workspace.name, inviter_name=inviter, email=invitation.email,
                                  role=invitation.role, expires_at=invitation.expires_at)  # type: ignore[arg-type]


@router.post("/invitations/{token}/accept", response_model=s.WorkspaceOut)
async def accept_invitation(token: str, auth: VerifiedAuthDep, services: ServicesDep, session: SessionDep,
                            meta: MetaDep) -> s.WorkspaceOut:
    invitation, workspace, _ = await _invitation_by_token(services, token)
    if invitation.email.lower() != auth.user.email.lower():
        raise Forbidden("This invitation was sent to a different email address.", code="invitation_email_mismatch")
    await set_rls_context(session, user_id=auth.user.id, workspace_id=workspace.id)
    existing = await session.get(WorkspaceMember, (workspace.id, auth.user.id))
    if existing is None:
        session.add(WorkspaceMember(workspace_id=workspace.id, user_id=auth.user.id, role=invitation.role,
                                    invited_by=invitation.invited_by))
    stored = await session.get(Invitation, invitation.id)
    if stored is not None:
        stored.accepted_at = utcnow()
    await audit.record(session, "member.joined", workspace_id=workspace.id, actor_user_id=auth.user.id,
                       target_type="user", target_id=auth.user.id, metadata={"role": invitation.role}, meta=meta)
    await session.flush()
    return await _workspace_out(session, workspace, existing.role if existing else invitation.role)


# ---- audit log ---------------------------------------------------------------
@router.get("/workspaces/{workspace_id}/audit-logs", response_model=s.Page[s.AuditLogOut])
async def list_audit_logs(ctx: Annotated[WorkspaceContext, Depends(require("audit.read"))], session: SessionDep,
                          limit: Annotated[int, Query(ge=1, le=100)] = 25, cursor: str | None = None,
                          action: str | None = None) -> s.Page[s.AuditLogOut]:
    stmt = select(AuditLog).where(AuditLog.workspace_id == ctx.workspace_id)
    if action:
        stmt = stmt.where(AuditLog.action.startswith(action[:64]))
    rows = (await session.execute(paginate(stmt, AuditLog, cursor, limit))).scalars().all()
    items, next_cursor = page_of(list(rows), limit)
    return s.Page[s.AuditLogOut](items=await audit_logs_out(session, items), next_cursor=next_cursor)
