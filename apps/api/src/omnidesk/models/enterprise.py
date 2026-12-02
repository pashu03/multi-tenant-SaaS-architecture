"""Phase 7 enterprise features: support access grants, verified domains and single sign-on (OIDC)."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text, text
from sqlalchemy.dialects.postgresql import CITEXT, UUID
from sqlalchemy.orm import Mapped, mapped_column

from omnidesk.core.db import Base
from omnidesk.models._types import OptionalTimestamp, Timestamp, UpdatedAt, UUIDPk


def _ws(unique: bool = False) -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False,
                         unique=unique)


class SupportAccessGrant(Base):
    """A platform administrator's time-limited, owner-approved access to a workspace's diagnostics."""

    __tablename__ = "support_access_grants"
    __table_args__ = (
        CheckConstraint("status IN ('requested','approved','denied','revoked')", name="status"),
        CheckConstraint("hours BETWEEN 1 AND 72", name="hours"),
        Index("ix_support_access_grants_ws", "workspace_id", "requested_at"),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = _ws()
    admin_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    hours: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="requested")
    requested_at: Mapped[Timestamp]
    decided_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True),
                                                         ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[OptionalTimestamp]
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WorkspaceDomain(Base):
    """An email domain a workspace proves it controls with a DNS TXT record (required for SSO)."""

    __tablename__ = "workspace_domains"
    __table_args__ = (
        Index("uq_workspace_domains_verified", "domain", unique=True, postgresql_where=text("verified_at IS NOT NULL")),
        Index("uq_workspace_domains_ws_domain", "workspace_id", "domain", unique=True),
    )

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = _ws()
    domain: Mapped[str] = mapped_column(CITEXT(), nullable=False)
    token: Mapped[str] = mapped_column(String(64), nullable=False)
    verified_at: Mapped[OptionalTimestamp]
    last_checked_at: Mapped[OptionalTimestamp]
    created_at: Mapped[Timestamp]


class SsoConnection(Base):
    """OpenID Connect single sign-on for a workspace (one per workspace)."""

    __tablename__ = "sso_connections"
    __table_args__ = (CheckConstraint("default_role IN ('member','viewer')", name="default_role"),)

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = _ws(unique=True)
    issuer: Mapped[str] = mapped_column(String(500), nullable=False)
    client_id: Mapped[str] = mapped_column(String(255), nullable=False)
    client_secret_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("secrets.id", ondelete="SET NULL"))
    authorization_endpoint: Mapped[str] = mapped_column(String(1000), nullable=False)
    token_endpoint: Mapped[str] = mapped_column(String(1000), nullable=False)
    userinfo_endpoint: Mapped[str | None] = mapped_column(String(1000))
    jwks_uri: Mapped[str] = mapped_column(String(1000), nullable=False)
    default_role: Mapped[str] = mapped_column(String(16), nullable=False, default="member")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    enforce: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True),
                                                         ForeignKey("users.id", ondelete="SET NULL"))
    last_login_at: Mapped[OptionalTimestamp]
    last_error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]
