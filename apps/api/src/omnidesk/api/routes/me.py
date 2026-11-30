"""/api/v1/me — profile, password, sessions, data export and account deletion."""

from __future__ import annotations

import json
import uuid

from fastapi import APIRouter, Response
from sqlalchemy import delete, func, select

from omnidesk.api import schemas as s
from omnidesk.api.cookies import clear_session_cookies
from omnidesk.api.deps import AuthDep, MetaDep, ServicesDep, SessionDep
from omnidesk.api.serializers import user_out
from omnidesk.core.db import set_rls_context
from omnidesk.core.errors import Conflict, Forbidden, NotFound, Unprocessable
from omnidesk.core.security import hash_password, utcnow, validate_password_strength, verify_password
from omnidesk.models import (
    AppConnection,
    AuditLog,
    McpExecution,
    McpServer,
    McpTool,
    Secret,
    User,
    UserSession,
    Workspace,
    WorkspaceMember,
)
from omnidesk.services import audit
from omnidesk.services import auth as auth_service

router = APIRouter(prefix="/api/v1/me", tags=["me"])


@router.get("", response_model=s.UserOut)
async def get_me(auth: AuthDep) -> s.UserOut:
    return user_out(auth.user)


@router.patch("", response_model=s.UserOut)
async def update_me(body: s.UpdateMeIn, auth: AuthDep, session: SessionDep) -> s.UserOut:
    user = auth.user
    for field, value in body.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(user, field, value)
    await session.flush()
    return user_out(user)


@router.post("/change-password", status_code=204)
async def change_password(body: s.ChangePasswordIn, auth: AuthDep, session: SessionDep, meta: MetaDep) -> Response:
    user = auth.user
    if user.password_hash is not None and not verify_password(user.password_hash, body.current_password or ""):
        raise Forbidden("Current password is incorrect.", code="invalid_credentials")
    problem = validate_password_strength(body.new_password, user.email)
    if problem:
        raise Unprocessable(problem, code="weak_password", errors=[{"loc": ["body", "new_password"], "msg": problem}])
    user.password_hash = hash_password(body.new_password)
    await auth_service.revoke_all_sessions(session, user.id, except_id=auth.session_id, reason="password_changed")
    await audit.record(session, "user.password_changed", actor_user_id=user.id, target_type="user",
                       target_id=user.id, meta=meta)
    return Response(status_code=204)


@router.get("/sessions", response_model=list[s.SessionOut])
async def list_sessions(auth: AuthDep, session: SessionDep) -> list[s.SessionOut]:
    rows = (await session.execute(
        select(UserSession).where(UserSession.user_id == auth.user.id, UserSession.revoked_at.is_(None),
                                  UserSession.expires_at > utcnow())
        .order_by(UserSession.last_used_at.desc())
    )).scalars().all()
    return [s.SessionOut(id=r.id, created_at=r.created_at, last_used_at=r.last_used_at,
                         ip_address=str(r.ip_address) if r.ip_address else None, user_agent=r.user_agent,
                         current=r.id == auth.session_id) for r in rows]


@router.delete("/sessions/{session_id}", status_code=204)
async def revoke_session(session_id: uuid.UUID, auth: AuthDep, session: SessionDep) -> Response:
    target = await session.get(UserSession, session_id)
    if target is None or target.user_id != auth.user.id:
        raise NotFound("Session not found.")
    await auth_service.revoke_session(session, session_id, "user_revoked")
    return Response(status_code=204)


@router.get("/export")
async def export_data(auth: AuthDep, session: SessionDep, meta: MetaDep) -> Response:
    """Portable copy of the user's data. Credentials are never exported."""
    user = auth.user
    memberships = (await session.execute(
        select(Workspace, WorkspaceMember.role).join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user.id)
    )).all()
    workspaces = []
    for workspace, role in memberships:
        await set_rls_context(session, user_id=user.id, workspace_id=workspace.id)
        entry: dict[str, object] = {"id": str(workspace.id), "name": workspace.name, "slug": workspace.slug,
                                    "type": workspace.type, "role": role}
        if role in ("owner", "admin"):
            servers = (await session.execute(select(McpServer))).scalars().all()
            tools = (await session.execute(select(McpTool))).scalars().all()
            entry["mcp_servers"] = [
                {"name": sv.name, "url": sv.url, "transport": sv.transport, "auth_type": sv.auth_type,
                 "tools": [{"name": t.name, "enabled": t.enabled, "policy": t.policy}
                           for t in tools if t.server_id == sv.id]}
                for sv in servers
            ]
        executions = (await session.execute(
            select(McpExecution).where(McpExecution.requested_by == user.id).order_by(McpExecution.created_at)
        )).scalars().all()
        my_apps = (await session.execute(
            select(AppConnection).where(AppConnection.user_id == user.id))).scalars().all()
        entry["my_connected_apps"] = [
            {"app": c.connector_key, "account": c.account_label, "permissions": c.scopes, "status": c.status,
             "connected_at": c.created_at.isoformat()} for c in my_apps
        ]
        entry["my_tool_executions"] = [
            {"tool": e.qualified_name, "status": e.status, "arguments": e.arguments, "result": e.result,
             "created_at": e.created_at.isoformat()} for e in executions
        ]
        workspaces.append(entry)
    await set_rls_context(session, user_id=user.id, workspace_id=None)
    activity = (await session.execute(
        select(AuditLog).where(AuditLog.workspace_id.is_(None), AuditLog.actor_user_id == user.id)
        .order_by(AuditLog.created_at)
    )).scalars().all()
    await audit.record(session, "user.data_exported", actor_user_id=user.id, target_type="user",
                       target_id=user.id, meta=meta)
    payload = {
        "exported_at": utcnow().isoformat(),
        "user": user_out(user).model_dump(mode="json"),
        "workspaces": workspaces,
        "account_activity": [{"action": a.action, "created_at": a.created_at.isoformat()} for a in activity],
    }
    return Response(json.dumps(payload, indent=2, default=str), media_type="application/json",
                    headers={"Content-Disposition": 'attachment; filename="omnidesk-export.json"'})


@router.delete("", status_code=204)
async def delete_account(body: s.DeleteAccountIn, auth: AuthDep, services: ServicesDep,
                         session: SessionDep) -> Response:
    user = auth.user
    if user.password_hash is not None and not verify_password(user.password_hash, body.password or ""):
        raise Forbidden("Password is incorrect.", code="invalid_credentials")
    memberships = (await session.execute(
        select(WorkspaceMember.workspace_id, WorkspaceMember.role).where(WorkspaceMember.user_id == user.id)
    )).all()
    to_delete: list[uuid.UUID] = []
    for workspace_id, role in memberships:
        members = int((await session.execute(
            select(func.count()).select_from(WorkspaceMember).where(WorkspaceMember.workspace_id == workspace_id)
        )).scalar_one())
        if members == 1:
            to_delete.append(workspace_id)
            continue
        if role == "owner":
            owners = int((await session.execute(
                select(func.count()).select_from(WorkspaceMember)
                .where(WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.role == "owner")
            )).scalar_one())
            if owners == 1:
                raise Conflict("Transfer ownership of your shared workspaces before deleting your account.",
                               code="ownership_transfer_required")
    # Audited, deliberate cross-tenant operation: runs as the schema owner.
    async with services.db.system_session() as system:
        # Personal app connections in shared workspaces: drop their encrypted tokens too
        # (the connection rows themselves cascade with the user).
        secret_ids = [sid for sid in (await system.execute(
            select(AppConnection.credential_secret_id).where(AppConnection.user_id == user.id))).scalars() if sid]
        if secret_ids:
            await system.execute(delete(Secret).where(Secret.id.in_(secret_ids)))
        if to_delete:
            await system.execute(delete(Workspace).where(Workspace.id.in_(to_delete)))
        await system.execute(delete(User).where(User.id == user.id))
        await audit.record(system, "user.deleted", actor_type="system",
                           metadata={"workspaces_deleted": len(to_delete)})
    response = Response(status_code=204)
    clear_session_cookies(response, services.settings)
    return response
