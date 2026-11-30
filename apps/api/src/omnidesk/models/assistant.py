"""AI Assistant (Phase 4): conversations and their messages.

A conversation is personal: it belongs to the member who started it, inside one workspace.
Message `content` is stored exactly in the Messages API format (content blocks), and assistant
turns are appended unchanged — including thinking blocks — so the history can be replayed as-is.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, String
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from omnidesk.core.db import Base
from omnidesk.models._types import Timestamp, UpdatedAt, UUIDPk


class AssistantConversation(Base):
    __tablename__ = "assistant_conversations"
    __table_args__ = (
        Index("ix_assistant_conversations_owner", "workspace_id", "user_id", "updated_at"),
        CheckConstraint("status IN ('idle','running','awaiting_approval')", name="status"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    # Set when this conversation is a run of an AI agent (Phase 5); runs are deleted with their agent.
    agent_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ai_agents.id", ondelete="CASCADE"), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(120), nullable=False, default="New conversation")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="idle")
    # tool_use_id -> execution_id for tool calls of the last assistant turn that are not answered yet.
    pending: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]


class AssistantMessage(Base):
    __tablename__ = "assistant_messages"
    __table_args__ = (
        Index("ix_assistant_messages_conversation", "conversation_id", "seq"),
        Index("ix_assistant_messages_workspace_created", "workspace_id", "created_at"),
        CheckConstraint("role IN ('user','assistant')", name="role"),
        CheckConstraint("kind IN ('text','tool_results','assistant')", name="kind"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("assistant_conversations.id", ondelete="CASCADE"), nullable=False)
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    # text: what the person typed · tool_results: answers to tool calls · assistant: a model turn
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False)
    # assistant turns: stop_reason, usage, model; tool_results: tool_use_id -> execution_id
    meta: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    created_at: Mapped[Timestamp]
