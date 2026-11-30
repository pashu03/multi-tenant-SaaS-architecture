"""AI Agents (Phase 5): saved, bounded assistants.

An agent stores *what* it may do, not *whose account* it uses: tools are saved as portable keys
(`app:<connector>/<action>` or `mcp:<server_slug>/<tool>`). When someone runs an agent, those keys are
matched against the tools *that person* may use right now, so a shared agent always acts with the
runner's own connections and permissions. Each run is an assistant conversation with `agent_id` set.
"""

from __future__ import annotations

import uuid

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from omnidesk.core.db import Base
from omnidesk.models._types import Timestamp, UpdatedAt, UUIDPk


class AiAgent(Base):
    __tablename__ = "ai_agents"
    __table_args__ = (
        Index("ix_ai_agents_workspace", "workspace_id", "updated_at"),
        CheckConstraint("approval_mode IN ('policy','always','read_only')", name="approval_mode"),
        CheckConstraint("visibility IN ('private','workspace')", name="visibility"),
        CheckConstraint("max_steps BETWEEN 1 AND 20", name="max_steps"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    instructions: Mapped[str] = mapped_column(Text, nullable=False, default="")
    tools: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list, server_default="[]")
    # policy: each tool's own policy · always: every action waits for approval · read_only: lookups only
    approval_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="policy")
    max_steps: Mapped[int] = mapped_column(Integer, nullable=False, default=6)
    visibility: Mapped[str] = mapped_column(String(16), nullable=False, default="private")
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]
