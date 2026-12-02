"""Phase 6 productivity: AI memory, tasks, calendar events, notifications, per-member preferences."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, DateTime, Float, ForeignKey, Index, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from omnidesk.core.db import Base
from omnidesk.models._types import OptionalTimestamp, Timestamp, UpdatedAt, UUIDPk

NOTIFICATION_KINDS = ("approval_requested", "workflow_failed", "workflow_waiting", "task_due", "task_assigned",
                      "integration_alert", "knowledge_failed", "billing", "support_access", "system")


def _ws() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)


class Memory(Base):
    __tablename__ = "memories"
    __table_args__ = (
        Index("ix_memories_owner", "workspace_id", "user_id", "updated_at"),
        CheckConstraint("kind IN ('preference','profile','project','responsibility','note')", name="kind"),
        CheckConstraint("source IN ('manual','suggested')", name="source"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = _ws()
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                               nullable=False)
    agent_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True),
                                                       ForeignKey("ai_agents.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(16), nullable=False, default="note")
    content: Mapped[str] = mapped_column(String(1000), nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="manual")
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]


class MemberPreferences(Base):
    __tablename__ = "member_preferences"

    workspace_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    memory_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    notifications: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    updated_at: Mapped[UpdatedAt]


class AiUsageEvent(Base):
    """One AI request made by a feature other than the assistant/workflows/ask (counts as a credit)."""

    __tablename__ = "ai_usage_events"
    __table_args__ = (Index("ix_ai_usage_events_month", "workspace_id", "created_at"),)

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = _ws()
    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    feature: Mapped[str] = mapped_column(String(40), nullable=False)
    created_at: Mapped[Timestamp]


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (
        Index("ix_tasks_board", "workspace_id", "status", "position"),
        Index("ix_tasks_reminders", "remind_at",
              postgresql_where=text("reminded_at IS NULL AND remind_at IS NOT NULL")),
        CheckConstraint("status IN ('todo','in_progress','blocked','done')", name="status"),
        CheckConstraint("priority IN ('low','medium','high','urgent')", name="priority"),
        CheckConstraint("visibility IN ('private','workspace')", name="visibility"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = _ws()
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True),
                                                         ForeignKey("users.id", ondelete="SET NULL"))
    assignee_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True),
                                                          ForeignKey("users.id", ondelete="SET NULL"))
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="todo")
    priority: Mapped[str] = mapped_column(String(16), nullable=False, default="medium")
    due_at: Mapped[OptionalTimestamp]
    remind_at: Mapped[OptionalTimestamp]
    reminded_at: Mapped[OptionalTimestamp]
    position: Mapped[float] = mapped_column(Float, nullable=False, default=1024.0)
    visibility: Mapped[str] = mapped_column(String(16), nullable=False, default="private")
    source_type: Mapped[str] = mapped_column(String(16), nullable=False, default="manual")
    source_url: Mapped[str | None] = mapped_column(String(2048))
    source_label: Mapped[str | None] = mapped_column(String(200))
    completed_at: Mapped[OptionalTimestamp]
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]


class CalendarEvent(Base):
    __tablename__ = "calendar_events"
    __table_args__ = (
        Index("ix_calendar_events_range", "workspace_id", "start_at", "end_at"),
        CheckConstraint("end_at >= start_at", name="end_after_start"),
        CheckConstraint("visibility IN ('private','workspace')", name="visibility"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = _ws()
    owner_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    location: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    all_day: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    visibility: Mapped[str] = mapped_column(String(16), nullable=False, default="private")
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (
        Index("ix_notifications_inbox", "workspace_id", "user_id", "created_at"),
        Index("ix_notifications_unread", "workspace_id", "user_id", postgresql_where=text("read_at IS NULL")),
        CheckConstraint(f"kind IN {NOTIFICATION_KINDS}", name="kind"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = _ws()
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"),
                                               nullable=False)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str] = mapped_column(String(1000), nullable=False, default="")
    link: Mapped[str | None] = mapped_column(String(500))
    dedupe_key: Mapped[str | None] = mapped_column(String(200))
    read_at: Mapped[OptionalTimestamp]
    created_at: Mapped[Timestamp]
