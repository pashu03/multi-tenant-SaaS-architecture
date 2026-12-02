"""Subscriptions, usage metering, Stripe Checkout / Customer Portal and webhook processing.

Source of truth: Stripe owns payment state; our `subscriptions` row mirrors it and is only changed by
(1) verified webhooks, (2) the Stripe response to a plan change we requested, or (3) an audited platform
administrator assignment for plans that are not sold online (Enterprise, comps).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import structlog
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.billing.stripe import InvalidSignature, StripeClient, StripeError, verify_signature
from omnidesk.core.config import Settings
from omnidesk.core.db import Database
from omnidesk.core.errors import AppError, BadRequest, Conflict, ServiceUnavailable, Unprocessable
from omnidesk.core.security import utcnow
from omnidesk.models import (
    AppConnection,
    BillingEvent,
    Invitation,
    KnowledgeDocument,
    McpExecution,
    McpServer,
    Plan,
    Subscription,
    User,
    Workspace,
    WorkspaceMember,
)
from omnidesk.services import audit
from omnidesk.services.notifications import Notifier

log = structlog.get_logger(__name__)

# Stripe statuses under which the paid plan applies. `past_due` keeps access while Stripe retries the card.
ACTIVE_STATUSES = {"active", "trialing", "past_due"}
# Terminal statuses: the workspace falls back to the Free plan.
ENDED_STATUSES = {"canceled", "unpaid", "incomplete_expired"}


def lookup_key(plan_key: str) -> str:
    return f"omnidesk_{plan_key}_monthly"


class BillingDisabled(ServiceUnavailable):
    code = "billing_disabled"
    title = "Online billing is not configured"


@dataclass(frozen=True)
class UsageLine:
    key: str
    label: str
    used: int
    limit: int | None
    period: str  # month | day | total


def _ts(value: Any) -> datetime | None:
    return datetime.fromtimestamp(int(value), UTC) if isinstance(value, int | float) and value else None


def _month_start() -> datetime:
    return datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)


class BillingService:
    def __init__(self, settings: Settings, db: Database, notifier: Notifier, ai_credits: Any,
                 workflow_runs: Any) -> None:
        self.settings = settings
        self.db = db
        self.notifier = notifier
        self._ai_credits = ai_credits          # async (session, workspace_id) -> int
        self._workflow_runs = workflow_runs    # async (session, workspace_id) -> int
        self.stripe: StripeClient | None = None
        if settings.stripe_secret_key:
            self.stripe = StripeClient(settings.stripe_secret_key.get_secret_value(),
                                       base_url=settings.stripe_api_base)

    @property
    def enabled(self) -> bool:
        return self.stripe is not None and self.settings.stripe_webhook_secret is not None

    def _client(self) -> StripeClient:
        if not self.enabled or self.stripe is None:
            raise BillingDisabled("Online payments are not configured on this server (STRIPE_SECRET_KEY and "
                                  "STRIPE_WEBHOOK_SECRET).")
        return self.stripe

    async def close(self) -> None:
        if self.stripe is not None:
            await self.stripe.close()

    # ------------------------------------------------------------------ reading
    async def subscription(self, session: AsyncSession, workspace_id: uuid.UUID) -> Subscription:
        sub = (await session.execute(select(Subscription).where(
            Subscription.workspace_id == workspace_id))).scalar_one_or_none()
        if sub is None:  # defensive: every workspace gets one at creation
            sub = Subscription(workspace_id=workspace_id, plan_key="free", status="active")
            session.add(sub)
            await session.flush()
        return sub

    async def usage(self, session: AsyncSession, workspace_id: uuid.UUID, limits: dict[str, Any],
                    owner_id: uuid.UUID | None) -> list[UsageLine]:
        """Current consumption against every plan limit (RLS session for this workspace)."""
        def cap(key: str) -> int | None:
            value = limits.get(key)
            return None if value is None else int(value)

        async def count(model: Any, *where: Any) -> int:
            return int((await session.execute(select(func.count()).select_from(model).where(*where))).scalar_one())

        day = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
        members = await count(WorkspaceMember, WorkspaceMember.workspace_id == workspace_id)
        pending = await count(Invitation, Invitation.accepted_at.is_(None), Invitation.expires_at > utcnow())
        docs, size = (await session.execute(select(func.count(), func.coalesce(
            func.sum(KnowledgeDocument.size_bytes), 0)).select_from(KnowledgeDocument))).one()
        lines = [
            UsageLine("ai_credits_monthly", "AI requests", await self._ai_credits(session, workspace_id),
                      cap("ai_credits_monthly"), "month"),
            UsageLine("workflow_runs_monthly", "Workflow runs", await self._workflow_runs(session, workspace_id),
                      cap("workflow_runs_monthly"), "month"),
            UsageLine("tool_executions_daily", "Tool executions", await count(
                McpExecution, McpExecution.created_at >= day), cap("tool_executions_daily"), "day"),
            UsageLine("mcp_servers", "MCP servers", await count(McpServer), cap("mcp_servers"), "total"),
            UsageLine("connected_apps", "Connected apps", await count(AppConnection), cap("connected_apps"), "total"),
            UsageLine("members_per_workspace", "Members and pending invitations", members + pending,
                      cap("members_per_workspace"), "total"),
            UsageLine("knowledge_documents", "Knowledge documents", int(docs), cap("knowledge_documents"), "total"),
            UsageLine("knowledge_storage_mb", "Knowledge storage (MB)", -(-int(size) // (1024 * 1024)),
                      cap("knowledge_storage_mb"), "total"),
        ]
        if owner_id is not None:
            async with self.db.system_session() as system:  # counts across the owner's workspaces only
                owned = int((await system.execute(select(func.count()).select_from(WorkspaceMember).where(
                    WorkspaceMember.user_id == owner_id, WorkspaceMember.role == "owner"))).scalar_one())
            lines.append(UsageLine("workspaces", "Workspaces owned by the owner", owned, cap("workspaces"), "total"))
        return lines

    async def invoices(self, session: AsyncSession, workspace_id: uuid.UUID) -> list[dict[str, Any]]:
        sub = await self.subscription(session, workspace_id)
        if not self.enabled or not sub.stripe_customer_id:
            return []
        try:
            rows = await self._client().list_invoices(customer=sub.stripe_customer_id)
        except StripeError as exc:
            raise ServiceUnavailable(f"Stripe: {exc.message}", code="stripe_error") from exc
        return [{
            "id": r.get("id"), "number": r.get("number"), "status": r.get("status"),
            "amount_due": r.get("amount_due") or 0, "amount_paid": r.get("amount_paid") or 0,
            "currency": r.get("currency") or "usd", "created": _ts(r.get("created")),
            "hosted_invoice_url": r.get("hosted_invoice_url"), "invoice_pdf": r.get("invoice_pdf"),
        } for r in rows]

    # ------------------------------------------------------------------ plan changes
    async def _price(self, plan: Plan) -> str:
        if plan.stripe_price_id:
            return plan.stripe_price_id
        prices = await self._client().prices_by_lookup_key([lookup_key(plan.key)])
        if not prices:
            raise Unprocessable(f"No Stripe price exists for the {plan.name} plan yet. An operator must run "
                                "`omnidesk stripe-sync` once.", code="price_missing")
        return str(prices[0]["id"])

    async def checkout(self, session: AsyncSession, *, workspace: Workspace, user: User,
                       plan_key: str) -> dict[str, Any]:
        """Start Checkout for a first paid plan, or switch an existing Stripe subscription's price."""
        client = self._client()
        plan = await session.get(Plan, plan_key)
        if plan is None or not plan.is_public:
            raise Unprocessable("Unknown plan.", code="unknown_plan")
        if not plan.price_monthly_cents:
            code = "contact_sales" if plan.price_monthly_cents is None else "plan_free"
            message = ("The Enterprise plan is arranged with our team; contact sales." if code == "contact_sales"
                       else "To move to the Free plan, cancel your subscription instead.")
            raise Unprocessable(message, code=code)
        sub = await self.subscription(session, workspace.id)
        try:
            price = await self._price(plan)
            if sub.stripe_subscription_id and sub.status not in ENDED_STATUSES:
                if sub.plan_key == plan.key:
                    raise Conflict(f"This workspace is already on the {plan.name} plan.", code="already_on_plan")
                remote = await client.get_subscription(sub.stripe_subscription_id)
                items = (remote.get("items") or {}).get("data") or []
                if not items:
                    raise ServiceUnavailable("The Stripe subscription has no items.", code="stripe_error")
                updated = await client.update_subscription(sub.stripe_subscription_id, {
                    "items": [{"id": items[0]["id"], "price": price}], "proration_behavior": "create_prorations",
                    "cancel_at_period_end": False, "metadata": {"workspace_id": str(workspace.id)}})
                previous = sub.plan_key
                await self._apply(session, sub, updated)
                await audit.record(session, "billing.plan_changed", workspace_id=workspace.id,
                                   actor_user_id=user.id, target_type="subscription", target_id=sub.id,
                                   metadata={"from": previous, "to": sub.plan_key, "via": "stripe_update"})
                return {"status": "updated", "url": None, "plan_key": sub.plan_key}
            if not sub.stripe_customer_id:
                customer = await client.create_customer(email=user.email, name=workspace.name,
                                                        workspace_id=str(workspace.id))
                sub.stripe_customer_id = str(customer["id"])
                await session.flush()
            base = f"{self.settings.app_base_url}/w/{workspace.id}/billing"
            checkout = await client.create_checkout_session(
                customer=sub.stripe_customer_id, price=price, workspace_id=str(workspace.id), plan_key=plan.key,
                success_url=f"{base}?checkout=success", cancel_url=f"{base}?checkout=cancelled")
        except StripeError as exc:
            raise ServiceUnavailable(f"Stripe: {exc.message}", code="stripe_error") from exc
        await audit.record(session, "billing.checkout_started", workspace_id=workspace.id, actor_user_id=user.id,
                           target_type="subscription", target_id=sub.id, metadata={"plan": plan.key})
        return {"status": "checkout", "url": checkout.get("url"), "plan_key": sub.plan_key}

    async def portal(self, session: AsyncSession, workspace_id: uuid.UUID) -> str:
        client = self._client()
        sub = await self.subscription(session, workspace_id)
        if not sub.stripe_customer_id:
            raise Conflict("This workspace has no billing account yet. Choose a paid plan first.",
                           code="no_billing_account")
        try:
            portal = await client.create_portal_session(
                customer=sub.stripe_customer_id, return_url=f"{self.settings.app_base_url}/w/{workspace_id}/billing")
        except StripeError as exc:
            raise ServiceUnavailable(f"Stripe: {exc.message}", code="stripe_error") from exc
        return str(portal["url"])

    async def set_cancel_at_period_end(self, session: AsyncSession, *, workspace_id: uuid.UUID, user: User,
                                       cancel: bool) -> Subscription:
        client = self._client()
        sub = await self.subscription(session, workspace_id)
        if not sub.stripe_subscription_id or sub.status in ENDED_STATUSES:
            raise Conflict("This workspace has no paid subscription.", code="no_subscription")
        try:
            remote = await client.update_subscription(sub.stripe_subscription_id, {"cancel_at_period_end": cancel})
        except StripeError as exc:
            raise ServiceUnavailable(f"Stripe: {exc.message}", code="stripe_error") from exc
        await self._apply(session, sub, remote)
        await audit.record(session, "billing.cancel_scheduled" if cancel else "billing.cancel_undone",
                           workspace_id=workspace_id, actor_user_id=user.id, target_type="subscription",
                           target_id=sub.id)
        return sub

    async def assign_plan(self, system: AsyncSession, *, workspace_id: uuid.UUID, plan_key: str,
                          admin: User, reason: str) -> Subscription:
        """Platform-admin assignment (Enterprise contracts, comps). Not allowed over a live Stripe subscription."""
        plan = await system.get(Plan, plan_key)
        if plan is None:
            raise Unprocessable("Unknown plan.", code="unknown_plan")
        sub = (await system.execute(select(Subscription).where(
            Subscription.workspace_id == workspace_id))).scalar_one()
        if sub.stripe_subscription_id and sub.status not in ENDED_STATUSES:
            raise Conflict("This workspace pays through Stripe; change the plan there or cancel it first.",
                           code="stripe_managed")
        previous = sub.plan_key
        sub.plan_key, sub.status = plan.key, "active"
        sub.current_period_start = sub.current_period_end = None
        sub.cancel_at_period_end = False
        await audit.record(system, "billing.plan_assigned", workspace_id=workspace_id, actor_user_id=admin.id,
                           target_type="subscription", target_id=sub.id,
                           metadata={"from": previous, "to": plan.key, "reason": reason})
        await self._notify_owners(system, workspace_id, f"Your workspace plan is now {plan.name}",
                                  f"A platform administrator changed the plan from {previous} to {plan.key}.")
        return sub

    # ------------------------------------------------------------------ webhooks
    async def handle_webhook(self, payload: bytes, signature: str) -> str:
        if not self.enabled or self.settings.stripe_webhook_secret is None:
            raise BillingDisabled()
        try:
            event = verify_signature(payload, signature, self.settings.stripe_webhook_secret.get_secret_value(),
                                     tolerance=self.settings.stripe_webhook_tolerance_seconds)
        except InvalidSignature as exc:
            raise BadRequest(f"Invalid Stripe signature: {exc}", code="invalid_signature") from exc
        event_id, event_type = str(event["id"]), str(event["type"])
        async with self.db.system_session() as system:
            await system.execute(insert(BillingEvent).values(id=event_id, type=event_type[:80])
                                 .on_conflict_do_nothing(index_elements=["id"]))
        try:
            async with self.db.system_session() as system:
                row = (await system.execute(select(BillingEvent).where(BillingEvent.id == event_id)
                                            .with_for_update())).scalar_one()
                if row.processed_at is not None:
                    return "duplicate"
                row.workspace_id = await self._dispatch(
                    system, event_type, (event.get("data") or {}).get("object") or {})
                row.processed_at = utcnow()
                row.error = None
        except AppError:
            raise
        except Exception as exc:  # recorded; Stripe retries on a non-2xx response
            log.exception("stripe_webhook_failed", event_id=event_id, type=event_type)
            async with self.db.system_session() as again:
                failed = await again.get(BillingEvent, event_id)
                if failed is not None:
                    failed.error = f"{type(exc).__name__}: {exc}"[:1000]
            raise ServiceUnavailable("Webhook processing failed; Stripe will retry.", code="webhook_failed") from exc
        return "processed"

    async def _dispatch(self, system: AsyncSession, event_type: str, obj: dict[str, Any]) -> uuid.UUID | None:
        if event_type == "checkout.session.completed":
            if obj.get("mode") != "subscription" or not obj.get("subscription"):
                return None
            workspace_id = _uuid(obj.get("client_reference_id") or (obj.get("metadata") or {}).get("workspace_id"))
            sub = await self._find(system, workspace_id=workspace_id, customer=obj.get("customer"))
            if sub is None:
                return None
            remote = await self._client().get_subscription(str(obj["subscription"]))
            await self._apply(system, sub, remote, notify=True)
            return sub.workspace_id
        if event_type in ("customer.subscription.created", "customer.subscription.updated",
                          "customer.subscription.deleted"):
            sub = await self._find(system, workspace_id=_uuid((obj.get("metadata") or {}).get("workspace_id")),
                                   customer=obj.get("customer"), subscription_id=obj.get("id"))
            if sub is None:
                return None
            if sub.stripe_subscription_id and obj.get("id") != sub.stripe_subscription_id \
                    and sub.status not in ENDED_STATUSES and obj.get("status") in ENDED_STATUSES:
                return sub.workspace_id  # an old subscription ending must not cancel the current one
            await self._apply(system, sub, obj, notify=True)
            return sub.workspace_id
        if event_type == "invoice.payment_failed":
            sub = await self._find(system, customer=obj.get("customer"))
            if sub is None:
                return None
            await self._notify_owners(system, sub.workspace_id, "Payment failed for your OmniDesk subscription",
                                      "Stripe could not charge your card. Update your payment method from the "
                                      "Billing page to keep your plan.", dedupe_key=f"invoice:{obj.get('id')}")
            return sub.workspace_id
        return None

    async def _find(self, system: AsyncSession, *, workspace_id: uuid.UUID | None = None,
                    customer: Any = None, subscription_id: Any = None) -> Subscription | None:
        if subscription_id:
            sub = (await system.execute(select(Subscription).where(
                Subscription.stripe_subscription_id == str(subscription_id)))).scalar_one_or_none()
            if sub is not None:
                return sub
        if workspace_id is not None:
            sub = (await system.execute(select(Subscription).where(
                Subscription.workspace_id == workspace_id))).scalar_one_or_none()
            if sub is not None and (not customer or sub.stripe_customer_id in (None, str(customer))):
                return sub
        if customer:
            return (await system.execute(select(Subscription).where(
                Subscription.stripe_customer_id == str(customer)))).scalar_one_or_none()
        return None

    async def _plan_for_price(self, session: AsyncSession, price: dict[str, Any]) -> str | None:
        plans = (await session.execute(select(Plan))).scalars().all()
        for plan in plans:
            if price.get("id") and plan.stripe_price_id == price.get("id"):
                return plan.key
            if price.get("lookup_key") and price.get("lookup_key") == lookup_key(plan.key):
                return plan.key
        return None

    async def _apply(self, session: AsyncSession, sub: Subscription, remote: dict[str, Any], *,
                     notify: bool = False) -> None:
        """Mirror a Stripe subscription object onto our row."""
        status = str(remote.get("status") or "")
        items = (remote.get("items") or {}).get("data") or []
        item = items[0] if items else {}
        previous = sub.plan_key
        if status in ENDED_STATUSES:
            sub.plan_key, sub.status = "free", "active"
            sub.stripe_subscription_id = None
            sub.cancel_at_period_end = False
            sub.current_period_start = sub.current_period_end = None
        else:
            plan_key = await self._plan_for_price(session, item.get("price") or {})
            if plan_key is None:
                log.warning("stripe_unknown_price", price=(item.get("price") or {}).get("id"))
                return
            sub.stripe_subscription_id = str(remote.get("id"))
            if remote.get("customer"):
                sub.stripe_customer_id = str(remote["customer"])
            sub.status = status
            if status in ACTIVE_STATUSES:
                sub.plan_key = plan_key  # `incomplete` (unpaid first invoice) never grants the plan
            sub.cancel_at_period_end = bool(remote.get("cancel_at_period_end"))
            # Newer API versions put the billing period on the item; older ones on the subscription.
            sub.current_period_start = _ts(item.get("current_period_start") or remote.get("current_period_start"))
            sub.current_period_end = _ts(item.get("current_period_end") or remote.get("current_period_end"))
        await session.flush()
        if sub.plan_key != previous:
            await audit.record(session, "billing.plan_changed", workspace_id=sub.workspace_id, actor_type="system",
                               target_type="subscription", target_id=sub.id,
                               metadata={"from": previous, "to": sub.plan_key, "stripe_status": status})
            if notify:
                name = (await session.get(Plan, sub.plan_key))
                await self._notify_owners(session, sub.workspace_id,
                                          f"Your workspace is now on the {name.name if name else sub.plan_key} plan",
                                          f"Plan changed from {previous} to {sub.plan_key}.")

    async def _notify_owners(self, system: AsyncSession, workspace_id: uuid.UUID, title: str, body: str,
                             dedupe_key: str | None = None) -> None:
        owners = (await system.execute(select(WorkspaceMember.user_id).where(
            WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.role == "owner"))).scalars().all()
        for user_id in owners:
            await self.notifier.notify(system, workspace_id=workspace_id, user_id=user_id, kind="billing",
                                       title=title, body=body, link=f"/w/{workspace_id}/billing",
                                       dedupe_key=dedupe_key)

    # ------------------------------------------------------------------ operator setup
    async def sync_prices(self) -> list[str]:
        """Create (once) a Stripe product + monthly price for every paid public plan."""
        client = self._client()
        out = []
        async with self.db.system_session() as system:
            plans = (await system.execute(select(Plan).where(Plan.is_public.is_(True)))).scalars().all()
            existing = {p.get("lookup_key"): p for p in await client.prices_by_lookup_key(
                [lookup_key(p.key) for p in plans])}
            for plan in plans:
                if not plan.price_monthly_cents:
                    continue
                key = lookup_key(plan.key)
                price = existing.get(key)
                if price is None or price.get("unit_amount") != plan.price_monthly_cents:
                    product = await client.create_product(name=plan.name, description=plan.description,
                                                          plan_key=plan.key)
                    price = await client.create_price(product=str(product["id"]), amount_cents=plan.price_monthly_cents,
                                                      currency=plan.currency, lookup_key=key)
                    out.append(f"created  {plan.key}: {price['id']}")
                else:
                    out.append(f"exists   {plan.key}: {price['id']}")
                plan.stripe_price_id = str(price["id"])
        return out


def _uuid(value: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(value)) if value else None
    except ValueError:
        return None
