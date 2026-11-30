"""App connections: a person's account at a third-party app (GitHub, Gmail, …) linked to a workspace.

A connection is *personal*: it belongs to the member who connected it. Only that member can run its
tools or see their results, even inside a shared team workspace. Credentials (OAuth tokens or a bot
token) live encrypted in `secrets`; this row only references them.
"""

from __future__ import annotations

import uuid

from sqlalchemy import CheckConstraint, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import ARRAY, UUID
from sqlalchemy.orm import Mapped, mapped_column

from omnidesk.core.db import Base
from omnidesk.models._types import OptionalTimestamp, Timestamp, UpdatedAt, UUIDPk


class AppConnection(Base):
    __tablename__ = "app_connections"
    __table_args__ = (
        UniqueConstraint("workspace_id", "slug", name="uq_app_connections_workspace_slug"),
        UniqueConstraint("workspace_id", "user_id", "connector_key", "account_id",
                         name="uq_app_connections_account"),
        CheckConstraint("status IN ('active','expired','error')", name="status"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    connector_key: Mapped[str] = mapped_column(String(40), nullable=False)
    # Stable tool namespace for the connection's lifetime, e.g. "github" or "gmail_2".
    slug: Mapped[str] = mapped_column(String(40), nullable=False)
    account_id: Mapped[str] = mapped_column(String(255), nullable=False)
    account_label: Mapped[str] = mapped_column(String(255), nullable=False)
    scopes: Mapped[list[str]] = mapped_column(ARRAY(String(255)), nullable=False, default=list,
                                              server_default="{}")
    credential_secret_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("secrets.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    last_error: Mapped[str | None] = mapped_column(Text)
    last_used_at: Mapped[OptionalTimestamp]
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]
