"""Plans (configurable pricing & limits) and per-workspace subscriptions.

Every workspace has exactly one subscription row. Free and admin-assigned plans have no Stripe ids; paid
plans are created through Stripe Checkout and kept in sync by verified webhooks (`billing_events`).
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from omnidesk.core.db import Base
from omnidesk.models._types import OptionalTimestamp, Timestamp, UpdatedAt, UUIDPk


class Plan(Base):
    __tablename__ = "plans"

    key: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    price_monthly_cents: Mapped[int | None] = mapped_column(Integer)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="usd", server_default="usd")
    limits: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    features: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    is_public: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    stripe_price_id: Mapped[str | None] = mapped_column(String(128))
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]


class Subscription(Base):
    __tablename__ = "subscriptions"

    id: Mapped[UUIDPk]
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), unique=True, nullable=False)
    plan_key: Mapped[str] = mapped_column(String(32), ForeignKey("plans.key"), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="active")
    current_period_start: Mapped[OptionalTimestamp]
    current_period_end: Mapped[OptionalTimestamp]
    cancel_at_period_end: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False,
                                                       server_default="false")
    stripe_customer_id: Mapped[str | None] = mapped_column(String(128))
    stripe_subscription_id: Mapped[str | None] = mapped_column(String(128), unique=True)
    created_at: Mapped[Timestamp]
    updated_at: Mapped[UpdatedAt]


class BillingEvent(Base):
    """Stripe webhook events already handled (idempotency). Written only by the system session."""

    __tablename__ = "billing_events"

    id: Mapped[str] = mapped_column(String(255), primary_key=True)  # Stripe event id (evt_...)
    type: Mapped[str] = mapped_column(String(80), nullable=False)
    workspace_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="SET NULL"))
    received_at: Mapped[Timestamp]
    processed_at: Mapped[OptionalTimestamp]
    error: Mapped[str | None] = mapped_column(Text)
