"""ORM → wire-model conversion (keeps secrets out of responses by construction)."""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.api import schemas as s
from omnidesk.models import AuditLog, Invitation, McpExecution, McpServer, McpTool, User


def user_out(user: User) -> s.UserOut:
    return s.UserOut(
        id=user.id, email=user.email, full_name=user.full_name, avatar_url=user.avatar_url,
        email_verified=user.email_verified, timezone=user.timezone, locale=user.locale,
        is_platform_admin=user.is_platform_admin, has_password=user.password_hash is not None,
        oauth_providers=sorted({a.provider for a in user.oauth_accounts}), created_at=user.created_at,
    )


async def users_by_id(session: AsyncSession, ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, s.UserRef]:
    wanted = {i for i in ids if i is not None}
    if not wanted:
        return {}
    rows = (await session.execute(select(User.id, User.email, User.full_name).where(User.id.in_(wanted)))).all()
    return {r.id: s.UserRef(id=r.id, email=r.email, full_name=r.full_name) for r in rows}


def server_out(server: McpServer, *, tool_count: int = 0, enabled_tool_count: int = 0,
               needing_review: int = 0) -> s.McpServerOut:
    return s.McpServerOut(
        id=server.id, name=server.name, slug=server.slug, description=server.description, url=server.url,
        transport=server.transport, auth_type=server.auth_type,
        has_credential=server.credential_secret_id is not None, credential_hint=server.credential_hint,
        custom_header_names=list(server.custom_header_names or []), timeout_seconds=server.timeout_seconds,
        enabled=server.enabled,
        enabled_capabilities={"tools": True, "resources": True, "prompts": True, **(server.enabled_capabilities or {})},
        status=server.status, last_checked_at=server.last_checked_at, last_error=server.last_error,
        consecutive_failures=server.consecutive_failures, protocol_version=server.protocol_version,
        server_info=server.server_info, capabilities=server.capabilities, tool_count=tool_count,
        enabled_tool_count=enabled_tool_count, tools_needing_review=needing_review,
        created_at=server.created_at, updated_at=server.updated_at,
    )


def tool_out(tool: McpTool, server_name: str) -> s.McpToolOut:
    return s.McpToolOut(
        id=tool.id, server_id=tool.server_id, connection_id=tool.connection_id, server_name=server_name,
        name=tool.name,
        qualified_name=tool.qualified_name, title=tool.title, description=tool.description,
        input_schema=tool.input_schema, output_schema=tool.output_schema,
        annotations=s.ToolAnnotationsOut(**{k: v for k, v in (tool.annotations or {}).items()
                                            if k in s.ToolAnnotationsOut.model_fields}),
        enabled=tool.enabled, policy=tool.policy, review_state=tool.review_state,  # type: ignore[arg-type]
        previous_definition=tool.previous_definition, is_available=tool.is_available,
        definition_hash=tool.definition_hash, first_seen_at=tool.first_seen_at, last_seen_at=tool.last_seen_at,
        updated_at=tool.updated_at,
    )


def execution_out(execution: McpExecution, users: dict[uuid.UUID, s.UserRef]) -> s.ExecutionOut:
    error = (s.ExecutionErrorOut(code=execution.error_code, message=execution.error_message)
             if execution.error_code else None)
    return s.ExecutionOut(
        id=execution.id, server_id=execution.server_id, connection_id=execution.connection_id,
        server_name=execution.server_name,
        tool_id=execution.tool_id, tool_name=execution.tool_name, qualified_name=execution.qualified_name,
        status=execution.status, source=execution.source, arguments=execution.arguments,  # type: ignore[arg-type]
        result=execution.result, error=error,
        requested_by=users.get(execution.requested_by) if execution.requested_by else None,
        approved_by=users.get(execution.approved_by) if execution.approved_by else None,
        duration_ms=execution.duration_ms, created_at=execution.created_at, started_at=execution.started_at,
        finished_at=execution.finished_at,
    )


async def executions_out(session: AsyncSession, executions: list[McpExecution]) -> list[s.ExecutionOut]:
    users = await users_by_id(session, [i for e in executions for i in (e.requested_by, e.approved_by)])
    return [execution_out(e, users) for e in executions]


async def audit_logs_out(session: AsyncSession, logs: list[AuditLog]) -> list[s.AuditLogOut]:
    users = await users_by_id(session, [log.actor_user_id for log in logs])
    return [
        s.AuditLogOut(
            id=log.id, action=log.action, actor=users.get(log.actor_user_id) if log.actor_user_id else None,
            actor_type=log.actor_type, target_type=log.target_type, target_id=log.target_id,
            metadata=log.metadata_, ip_address=str(log.ip_address) if log.ip_address else None,
            created_at=log.created_at,
        )
        for log in logs
    ]


async def invitations_out(session: AsyncSession, invitations: list[Invitation]) -> list[s.InvitationOut]:
    users = await users_by_id(session, [i.invited_by for i in invitations])
    return [
        s.InvitationOut(id=i.id, email=i.email, role=i.role,  # type: ignore[arg-type]
                        invited_by=users.get(i.invited_by) if i.invited_by else None,
                        expires_at=i.expires_at, created_at=i.created_at)
        for i in invitations
    ]
