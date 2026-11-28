"""Workspace lifecycle, membership and invitations."""

from __future__ import annotations

import re
import secrets
import unicodedata
import uuid
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.core.db import set_rls_context
from omnidesk.core.ids import uuid7
from omnidesk.core.security import hash_token, new_token, utcnow
from omnidesk.models import Invitation, Plan, Subscription, User, Workspace, WorkspaceMember


def slugify(value: str, max_len: int = 32, sep: str = "-") -> str:
    norm = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", sep, norm.lower()).strip(sep)
    return slug[:max_len].strip(sep) or "workspace"


async def create_workspace(
    session: AsyncSession, *, user: User, name: str, type_: str, plan_key: str
) -> Workspace:
    """Create a workspace owned by `user`. Switches the session's RLS context to the new workspace."""
    workspace_id = uuid7()
    await set_rls_context(session, user_id=user.id, workspace_id=workspace_id)
    plan = await session.get(Plan, plan_key) or await session.get(Plan, "free")
    assert plan is not None, "plans are seeded by migration 0002"
    base = slugify(name, max_len=24)
    for _attempt in range(8):
        slug = f"{base}-{secrets.token_hex(2)}"
        try:
            async with session.begin_nested():
                workspace = Workspace(id=workspace_id, name=name, slug=slug, type=type_, created_by=user.id)
                session.add(workspace)
                await session.flush()
            break
        except IntegrityError:
            continue
    else:  # pragma: no cover - astronomically unlikely
        raise RuntimeError("could not allocate a workspace slug")
    session.add(WorkspaceMember(workspace_id=workspace_id, user_id=user.id, role="owner"))
    session.add(Subscription(workspace_id=workspace_id, plan_key=plan.key, status="active",
                             current_period_start=utcnow()))
    await session.flush()
    return workspace


async def member_count(session: AsyncSession, workspace_id: uuid.UUID) -> int:
    return int((await session.execute(
        select(func.count()).select_from(WorkspaceMember).where(WorkspaceMember.workspace_id == workspace_id)
    )).scalar_one())


async def owner_count(session: AsyncSession, workspace_id: uuid.UUID) -> int:
    return int((await session.execute(
        select(func.count()).select_from(WorkspaceMember)
        .where(WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.role == "owner")
    )).scalar_one())


async def owned_team_workspace_count(session: AsyncSession, user_id: uuid.UUID) -> int:
    return int((await session.execute(
        select(func.count()).select_from(WorkspaceMember)
        .join(Workspace, Workspace.id == WorkspaceMember.workspace_id)
        .where(WorkspaceMember.user_id == user_id, WorkspaceMember.role == "owner", Workspace.type == "team")
    )).scalar_one())


async def personal_workspace_id(session: AsyncSession, user_id: uuid.UUID) -> uuid.UUID | None:
    return (await session.execute(
        select(Workspace.id).join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user_id, Workspace.type == "personal", WorkspaceMember.role == "owner")
        .limit(1)
    )).scalar_one_or_none()


def new_invitation(workspace_id: uuid.UUID, email: str, role: str, invited_by: uuid.UUID,
                   ttl_seconds: int) -> tuple[Invitation, str]:
    token = new_token()
    invitation = Invitation(
        workspace_id=workspace_id, email=email.lower(), role=role, token_hash=hash_token(token),
        invited_by=invited_by, expires_at=utcnow() + timedelta(seconds=ttl_seconds),
    )
    return invitation, token
