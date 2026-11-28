"""Plan-based entitlements and quota checks (limits live in the `plans` table, not in code)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.core.errors import PaymentRequired
from omnidesk.models import Plan, Subscription


@dataclass(frozen=True)
class Entitlements:
    plan_key: str
    plan_name: str
    limits: dict[str, Any] = field(default_factory=dict)
    features: tuple[str, ...] = ()

    def limit(self, key: str) -> int | None:
        value = self.limits.get(key)
        return None if value is None else int(value)

    def has(self, feature: str) -> bool:
        return feature in self.features

    def ensure_within(self, key: str, current: int, *, label: str) -> None:
        cap = self.limit(key)
        if cap is not None and current >= cap:
            raise PaymentRequired(
                f"Your {self.plan_name} plan allows {cap} {label}. Upgrade your plan to add more.",
                code="plan_limit",
            )

    def ensure_feature(self, feature: str, *, label: str) -> None:
        if not self.has(feature):
            raise PaymentRequired(f"{label} is not included in the {self.plan_name} plan.", code="plan_feature")


async def for_workspace(session: AsyncSession, workspace_id: uuid.UUID) -> Entitlements:
    row = (await session.execute(
        select(Plan).join(Subscription, Subscription.plan_key == Plan.key)
        .where(Subscription.workspace_id == workspace_id)
    )).scalar_one_or_none()
    if row is None:  # defensive: every workspace gets a subscription at creation
        row = await session.get(Plan, "free")
    assert row is not None
    return Entitlements(plan_key=row.key, plan_name=row.name, limits=dict(row.limits),
                        features=tuple(row.features))
