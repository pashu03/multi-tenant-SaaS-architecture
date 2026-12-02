"""Billing: plan, usage, Stripe Checkout / Customer Portal, cancellation and the Stripe webhook."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select

from omnidesk.api import schemas as s
from omnidesk.api.deps import ServicesDep, SessionDep, WorkspaceContext, require
from omnidesk.billing.service import ENDED_STATUSES
from omnidesk.core.errors import BadRequest
from omnidesk.models import Plan, WorkspaceMember
from omnidesk.services import entitlements

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/billing", tags=["billing"])
webhook = APIRouter(prefix="/api/v1/billing", tags=["billing"])

Read = Annotated[WorkspaceContext, Depends(require("billing.read"))]
Manage = Annotated[WorkspaceContext, Depends(require("billing.manage"))]

MAX_WEBHOOK_BYTES = 512 * 1024


async def _owner(session: SessionDep, workspace_id: uuid.UUID) -> uuid.UUID | None:
    return (await session.execute(select(WorkspaceMember.user_id).where(
        WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.role == "owner")
        .order_by(WorkspaceMember.created_at).limit(1))).scalar_one_or_none()


async def _billing(ctx: WorkspaceContext, services: ServicesDep, session: SessionDep) -> s.BillingOut:
    billing = services.billing
    sub = await billing.subscription(session, ctx.workspace_id)
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    plan = await session.get(Plan, sub.plan_key)
    usage = await billing.usage(session, ctx.workspace_id, ent.limits, await _owner(session, ctx.workspace_id))
    stripe_managed = bool(sub.stripe_subscription_id) and sub.status not in ENDED_STATUSES
    return s.BillingOut(
        plan=s.PlanOut.model_validate(plan),
        subscription=s.SubscriptionOut(
            status=sub.status, managed_by="stripe" if stripe_managed else "internal",
            current_period_end=sub.current_period_end, cancel_at_period_end=sub.cancel_at_period_end,
            has_billing_account=bool(sub.stripe_customer_id)),
        stripe_enabled=billing.enabled, can_manage="billing.manage" in ctx.permissions,
        usage=[s.UsageLineOut(key=u.key, label=u.label, used=u.used, limit=u.limit, period=u.period)  # type: ignore[arg-type]
               for u in usage],
    )


@router.get("", response_model=s.BillingOut)
async def get_billing(ctx: Read, services: ServicesDep, session: SessionDep) -> s.BillingOut:
    return await _billing(ctx, services, session)


@router.get("/invoices", response_model=list[s.InvoiceOut])
async def invoices(ctx: Read, services: ServicesDep, session: SessionDep) -> list[s.InvoiceOut]:
    return [s.InvoiceOut(**row) for row in await services.billing.invoices(session, ctx.workspace_id)]


@router.post("/checkout", response_model=s.CheckoutOut)
async def checkout(body: s.CheckoutIn, ctx: Manage, services: ServicesDep, session: SessionDep) -> s.CheckoutOut:
    result = await services.billing.checkout(session, workspace=ctx.workspace, user=ctx.user, plan_key=body.plan_key)
    return s.CheckoutOut(**result)


@router.post("/portal", response_model=s.UrlOut)
async def portal(ctx: Manage, services: ServicesDep, session: SessionDep) -> s.UrlOut:
    return s.UrlOut(url=await services.billing.portal(session, ctx.workspace_id))


@router.post("/cancel", response_model=s.BillingOut)
async def cancel(ctx: Manage, services: ServicesDep, session: SessionDep) -> s.BillingOut:
    await services.billing.set_cancel_at_period_end(session, workspace_id=ctx.workspace_id, user=ctx.user,
                                                    cancel=True)
    return await _billing(ctx, services, session)


@router.post("/resume", response_model=s.BillingOut)
async def resume(ctx: Manage, services: ServicesDep, session: SessionDep) -> s.BillingOut:
    await services.billing.set_cancel_at_period_end(session, workspace_id=ctx.workspace_id, user=ctx.user,
                                                    cancel=False)
    return await _billing(ctx, services, session)


@webhook.post("/stripe/webhook", include_in_schema=False)
async def stripe_webhook(request: Request, services: ServicesDep) -> dict[str, str]:
    """Stripe → OmniDesk. Authenticated only by the Stripe-Signature HMAC; processed idempotently."""
    payload = await request.body()
    if len(payload) > MAX_WEBHOOK_BYTES:
        raise BadRequest("Payload too large.", code="payload_too_large")
    signature = request.headers.get("stripe-signature")
    if not signature:
        raise BadRequest("Missing Stripe-Signature header.", code="invalid_signature")
    return {"status": await services.billing.handle_webhook(payload, signature)}
