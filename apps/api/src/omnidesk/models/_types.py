"""Shared column helpers."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from sqlalchemy import DateTime, String, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import mapped_column

from omnidesk.core.ids import uuid7

UUIDPk = Annotated[uuid.UUID, mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid7)]
Timestamp = Annotated[datetime, mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)]
UpdatedAt = Annotated[
    datetime,
    # Python-side onupdate: the new value is known without a round-trip (no expired attribute under async).
    mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=lambda: datetime.now(UTC),
                  nullable=False),
]
OptionalTimestamp = Annotated[datetime | None, mapped_column(DateTime(timezone=True), nullable=True)]
JsonDict = Annotated[dict[str, Any], mapped_column(JSONB, nullable=False, default=dict, server_default="{}")]
ShortStr = Annotated[str, mapped_column(String(255))]
