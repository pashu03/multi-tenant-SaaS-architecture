"""MCP Marketplace listings (platform-wide catalogue; not tenant data).

Listings are installed into a workspace as ordinary Custom MCP Servers. Each listing stores the result
of OmniDesk's last live check of the endpoint, so the catalogue never claims more than was verified.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from omnidesk.core.db import Base
from omnidesk.models._types import OptionalTimestamp, Timestamp, UpdatedAt, UUIDPk


class MarketplaceListing(Base):
    __tablename__ = "marketplace_listings"
    __table_args__ = (
        CheckConstraint("auth_type IN ('none','bearer','api_key','oauth')", name="auth_type"),
        CheckConstraint("transport IN ('streamable_http','sse')", name="transport"),
        CheckConstraint("source IN ('curated','admin')", name="source"),
        CheckConstraint("verification_status IN ('verified','auth_required','failed','unverified')",
                        name="verification_status"),
        CheckConstraint("category IN ('developer','docs','search','data','productivity','business','other')",
                        name="category"),
    )

    id: Mapped[UUIDPk]
    slug: Mapped[str] = mapped_column(String(60), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    publisher: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(String(600), nullable=False)
    category: Mapped[str] = mapped_column(String(20), nullable=False, default="other")
    tags: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    url: Mapped[str] = mapped_column(String(2048), nullable=False)
    transport: Mapped[str] = mapped_column(String(20), nullable=False, default="streamable_http")
    auth_type: Mapped[str] = mapped_column(String(16), nullable=False, default="none")
    auth_header_name: Mapped[str | None] = mapped_column(String(64))
    auth_help: Mapped[str | None] = mapped_column(Text)
    docs_url: Mapped[str | None] = mapped_column(String(2048))
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="admin")
    published: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    verification_status: Mapped[str] = mapped_column(String(16), nullable=False, default="unverified")
    verified_at: Mapped[OptionalTimestamp]
    verified_tools: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
    server_info: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    protocol_version: Mapped[str | None] = mapped_column(String(32))
    last_error: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]
