"""MCP Gateway: registered servers, the discovered tool registry, and execution logs."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from omnidesk.core.db import Base
from omnidesk.models._types import OptionalTimestamp, Timestamp, UpdatedAt, UUIDPk


class McpServer(Base):
    __tablename__ = "mcp_servers"
    __table_args__ = (
        UniqueConstraint("workspace_id", "slug", name="uq_mcp_servers_workspace_slug"),
        CheckConstraint("transport IN ('streamable_http','sse')", name="transport"),
        CheckConstraint("auth_type IN ('none','bearer','api_key','oauth')", name="auth_type"),
        CheckConstraint("status IN ('unknown','healthy','degraded','unhealthy','disconnected')", name="status"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    slug: Mapped[str] = mapped_column(String(40), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    url: Mapped[str] = mapped_column(String(2048), nullable=False)
    transport: Mapped[str] = mapped_column(String(32), nullable=False, default="streamable_http")
    auth_type: Mapped[str] = mapped_column(String(16), nullable=False, default="none")
    auth_header_name: Mapped[str | None] = mapped_column(String(64))
    credential_secret_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("secrets.id", ondelete="SET NULL"))
    headers_secret_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("secrets.id", ondelete="SET NULL"))
    credential_hint: Mapped[str | None] = mapped_column(String(32))
    custom_header_names: Mapped[list[str]] = mapped_column(ARRAY(String(64)), nullable=False, default=list,
                                                           server_default="{}")
    timeout_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    enabled_capabilities: Mapped[dict[str, bool]] = mapped_column(JSONB, nullable=False, default=dict)

    status: Mapped[str] = mapped_column(String(16), nullable=False, default="unknown")
    last_checked_at: Mapped[OptionalTimestamp]
    last_error: Mapped[str | None] = mapped_column(Text)
    consecutive_failures: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    circuit_open_until: Mapped[OptionalTimestamp]

    protocol_version: Mapped[str | None] = mapped_column(String(32))
    server_info: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    capabilities: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    instructions: Mapped[str | None] = mapped_column(Text)
    discovered_resources: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
    discovered_prompts: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
    last_discovered_at: Mapped[OptionalTimestamp]

    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True),
                                                         ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]


class McpTool(Base):
    __tablename__ = "mcp_tools"
    __table_args__ = (
        UniqueConstraint("server_id", "name", name="uq_mcp_tools_server_name"),
        UniqueConstraint("connection_id", "name", name="uq_mcp_tools_connection_name"),
        Index("ix_mcp_tools_workspace_qualified", "workspace_id", "qualified_name", unique=True),
        # A tool comes from exactly one source: a custom MCP server or a native app connection.
        CheckConstraint("(server_id IS NULL) <> (connection_id IS NULL)", name="single_source"),
        CheckConstraint("policy IN ('allow','require_approval','deny')", name="policy"),
        CheckConstraint("review_state IN ('new','approved','changed')", name="review_state"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    server_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("mcp_servers.id", ondelete="CASCADE"), nullable=True, index=True)
    connection_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("app_connections.id", ondelete="CASCADE"), nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    qualified_name: Mapped[str] = mapped_column(String(180), nullable=False)
    title: Mapped[str | None] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    input_schema: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    output_schema: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    annotations: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    definition_hash: Mapped[str] = mapped_column(String(80), nullable=False)
    previous_definition: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    policy: Mapped[str] = mapped_column(String(20), nullable=False, default="require_approval")
    review_state: Mapped[str] = mapped_column(String(16), nullable=False, default="new")
    is_available: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    first_seen_at: Mapped[Timestamp]
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[UpdatedAt]


class McpExecution(Base):
    __tablename__ = "mcp_executions"
    __table_args__ = (
        Index("ix_mcp_executions_workspace_created", "workspace_id", "created_at"),
        Index("ix_mcp_executions_workspace_status", "workspace_id", "status"),
        Index("ix_mcp_executions_server_created", "server_id", "created_at"),
        CheckConstraint(
            "status IN ('pending_approval','running','succeeded','failed','rejected')", name="status"),
        CheckConstraint("source IN ('manual','assistant','agent','workflow','search')", name="source"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    server_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("mcp_servers.id", ondelete="SET NULL"))
    tool_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("mcp_tools.id", ondelete="SET NULL"))
    connection_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("app_connections.id", ondelete="SET NULL"), index=True)
    server_name: Mapped[str] = mapped_column(String(80), nullable=False)
    tool_name: Mapped[str] = mapped_column(String(128), nullable=False)
    qualified_name: Mapped[str] = mapped_column(String(180), nullable=False)
    tool_definition_hash: Mapped[str] = mapped_column(String(80), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="manual")
    arguments: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    result: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    error_code: Mapped[str | None] = mapped_column(String(40))
    error_message: Mapped[str | None] = mapped_column(Text)
    requested_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True),
                                                           ForeignKey("users.id", ondelete="SET NULL"))
    approved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True),
                                                          ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[OptionalTimestamp]
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[Timestamp]
    started_at: Mapped[OptionalTimestamp]
    finished_at: Mapped[OptionalTimestamp]
