"""Audit trail helpers."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.models import AuditLog


@dataclass(frozen=True)
class RequestMeta:
    ip_address: str | None = None
    user_agent: str | None = None


async def record(
    session: AsyncSession,
    action: str,
    *,
    workspace_id: uuid.UUID | None = None,
    actor_user_id: uuid.UUID | None = None,
    actor_type: str = "user",
    target_type: str | None = None,
    target_id: uuid.UUID | str | None = None,
    metadata: dict[str, Any] | None = None,
    meta: RequestMeta | None = None,
) -> None:
    session.add(AuditLog(
        workspace_id=workspace_id,
        actor_user_id=actor_user_id,
        actor_type=actor_type,
        action=action,
        target_type=target_type,
        target_id=str(target_id) if target_id is not None else None,
        ip_address=meta.ip_address if meta else None,
        user_agent=(meta.user_agent or "")[:512] or None if meta else None,
        metadata_=metadata or {},
    ))
