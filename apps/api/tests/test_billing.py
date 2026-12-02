"""Billing: plans, usage, Stripe Checkout, plan changes, cancellation and verified webhooks."""

from __future__ import annotations

import time
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy import select, update

from omnidesk.billing.stripe import StripeClient
from omnidesk.models import AuditLog, BillingEvent, Plan
from tests.fake_stripe import API_KEY, WEBHOOK_SECRET, FakeStripe, deliver, event


@pytest.fixture
async def stripe(services: Any) -> AsyncIterator[FakeStripe]:
    fake = FakeStripe()
    billing = services.billing
    original_settings, original_client = billing.settings, billing.stripe
    billing.settings = original_settings.model_copy(update={
        "stripe_secret_key": SecretStr(API_KEY), "stripe_webhook_secret": SecretStr(WEBHOOK_SECRET)})
    billing.stripe = StripeClient(API_KEY, base_url="https://stripe.test",
                                  http=httpx.AsyncClient(transport=fake.transport()))
    try:
        yield fake
    finally:
        await billing.stripe.close()
        billing.settings, billing.stripe = original_settings, original_client
        async with services.db.system_session() as session:
            await session.execute(update(Plan).values(stripe_price_id=None))


def _usage(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {line["key"]: line for line in body["usage"]}


async def test_billing_without_stripe_is_read_only(make_user: Any, services: Any) -> None:
    owner = await make_user()
    body = (await owner.get(owner.ws("/billing"))).json()
    assert body["plan"]["key"] == "free" and body["stripe_enabled"] is False and body["can_manage"] is True
    assert body["subscription"] == {"status": "active", "managed_by": "internal", "current_period_end": None,
                                    "cancel_at_period_end": False, "has_billing_account": False}
    usage = _usage(body)
    assert usage["ai_credits_monthly"] == {"key": "ai_credits_monthly", "label": "AI requests", "used": 0,
                                           "limit": 100, "period": "month"}
    assert usage["members_per_workspace"]["used"] == 1 and usage["workspaces"]["used"] == 1
    r = await owner.post(owner.ws("/billing/checkout"), json={"plan_key": "professional"})
    assert r.status_code == 503 and r.json()["code"] == "billing_disabled"
    assert (await owner.get(owner.ws("/billing/invoices"))).json() == []
    webhook = await owner.client.post("/api/v1/billing/stripe/webhook", content=b"{}",
                                      headers={"Stripe-Signature": "t=1,v1=x"})
    assert webhook.status_code == 503


async def test_checkout_upgrade_cancel_and_webhooks(make_user: Any, services: Any, stripe: FakeStripe) -> None:
    from tests.test_workspaces import _invite_and_join, _team

    owner, member = await make_user("owner@example.com"), await make_user("member@example.com")
    owner.workspace_id = await _team(owner)
    await _invite_and_join(owner, member, owner.workspace_id, "member", services)
    member.workspace_id = owner.workspace_id

    assert sorted(await services.billing.sync_prices()) == [
        "created  business: price_0004", "created  professional: price_0002"]
    assert sorted(await services.billing.sync_prices()) == [
        "exists   business: price_0004", "exists   professional: price_0002"]

    assert (await member.post(member.ws("/billing/checkout"), json={"plan_key": "professional"})).status_code == 403
    for plan, code in (("enterprise", "contact_sales"), ("free", "plan_free"), ("nope", "unknown_plan")):
        r = await owner.post(owner.ws("/billing/checkout"), json={"plan_key": plan})
        assert r.status_code == 422 and r.json()["code"] == code
    assert (await owner.post(owner.ws("/billing/portal"))).json()["code"] == "no_billing_account"

    r = await owner.post(owner.ws("/billing/checkout"), json={"plan_key": "professional"})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "checkout" and r.json()["url"].startswith("https://checkout.stripe.test/")
    session_id = r.json()["url"].rsplit("/", 1)[1]
    created = stripe.sessions[session_id]
    assert created["client_reference_id"] == owner.workspace_id and created["price"] == "price_0002"
    assert created["success_url"].endswith(f"/w/{owner.workspace_id}/billing?checkout=success")
    assert stripe.customers[created["customer"]]["email"] == "owner@example.com"
    # nothing changes until Stripe confirms payment
    assert (await owner.get(owner.ws("/billing"))).json()["plan"]["key"] == "free"

    completed = stripe.complete_checkout(session_id)
    payload = event("checkout.session.completed", completed, "evt_checkout")
    assert (await deliver(owner.client, payload)).json() == {"status": "processed"}
    assert (await deliver(owner.client, payload)).json() == {"status": "duplicate"}
    body = (await owner.get(owner.ws("/billing"))).json()
    assert body["plan"]["key"] == "professional" and body["subscription"]["managed_by"] == "stripe"
    assert body["subscription"]["current_period_end"] and _usage(body)["ai_credits_monthly"]["limit"] == 5000
    inbox = (await owner.get(owner.ws("/notifications"))).json()["items"]
    assert inbox[0]["kind"] == "billing" and "Professional" in inbox[0]["title"]
    assert (await member.get(member.ws("/notifications"))).json()["items"] == []
    async with services.db.system_session() as session:
        actions = (await session.execute(select(AuditLog.action, AuditLog.metadata_).where(
            AuditLog.action.like("billing.%")).order_by(AuditLog.created_at))).all()
        processed = await session.get(BillingEvent, "evt_checkout")
    assert [a for a, _ in actions] == ["billing.checkout_started", "billing.plan_changed"]
    assert actions[1][1]["to"] == "professional"
    assert processed is not None and str(processed.workspace_id) == owner.workspace_id

    # upgrading an existing subscription swaps the price with proration instead of a second checkout
    r = await owner.post(owner.ws("/billing/checkout"), json={"plan_key": "business"})
    assert r.json() == {"status": "updated", "url": None, "plan_key": "business"}
    update_call = next(f for m, p, f in reversed(stripe.requests) if m == "POST" and p.startswith("/v1/subscriptions/"))
    assert update_call["proration_behavior"] == "create_prorations" and update_call["items[0][price]"] == "price_0004"
    r = await owner.post(owner.ws("/billing/checkout"), json={"plan_key": "business"})
    assert r.status_code == 409 and r.json()["code"] == "already_on_plan"

    assert (await owner.post(owner.ws("/billing/portal"))).json()["url"].startswith("https://billing.stripe.test/")
    cancelled = (await owner.post(owner.ws("/billing/cancel"))).json()
    assert cancelled["subscription"]["cancel_at_period_end"] is True and cancelled["plan"]["key"] == "business"
    assert (await owner.post(owner.ws("/billing/resume"))).json()["subscription"]["cancel_at_period_end"] is False

    sub_id = completed["subscription"]
    stripe.invoices.append({"id": "in_1", "customer": stripe.subscriptions[sub_id]["customer"], "number": "OD-0001",
                            "status": "open", "amount_due": 4900, "amount_paid": 0, "currency": "usd",
                            "created": int(time.time()), "hosted_invoice_url": "https://invoice.stripe.test/in_1",
                            "invoice_pdf": None})
    invoices = (await owner.get(owner.ws("/billing/invoices"))).json()
    assert invoices[0]["number"] == "OD-0001" and invoices[0]["amount_due"] == 4900

    failed = event("invoice.payment_failed", {"id": "in_1", "customer": stripe.subscriptions[sub_id]["customer"]})
    await deliver(owner.client, failed)
    await deliver(owner.client, event("invoice.payment_failed", {
        "id": "in_1", "customer": stripe.subscriptions[sub_id]["customer"]}))  # a retry of the same invoice
    titles = [n["title"] for n in (await owner.get(owner.ws("/notifications"))).json()["items"]]
    assert titles.count("Payment failed for your OmniDesk subscription") == 1
    await services.notifier.drain()
    assert any(m.to == "owner@example.com" and "Payment failed" in m.subject for m in services.email.outbox)

    ended = dict(stripe.subscriptions[sub_id], status="canceled")
    await deliver(owner.client, event("customer.subscription.deleted", ended))
    body = (await owner.get(owner.ws("/billing"))).json()
    assert body["plan"]["key"] == "free" and body["subscription"]["managed_by"] == "internal"
    assert body["subscription"]["has_billing_account"] is True  # the customer is kept for invoices and re-subscribing


async def test_webhook_security_and_unpaid_states(make_user: Any, services: Any, stripe: FakeStripe) -> None:
    owner = await make_user()
    await services.billing.sync_prices()
    r = await owner.post(owner.ws("/billing/checkout"), json={"plan_key": "professional"})
    session_id = r.json()["url"].rsplit("/", 1)[1]
    completed = stripe.complete_checkout(session_id, status="incomplete")
    payload = event("checkout.session.completed", completed)

    bad = await deliver(owner.client, payload, secret="whsec_wrong")
    assert bad.status_code == 400 and bad.json()["code"] == "invalid_signature"
    stale = await deliver(owner.client, payload, timestamp=int(time.time()) - 3600)
    assert stale.status_code == 400
    tampered = await owner.client.post("/api/v1/billing/stripe/webhook", content=payload + b" ", headers={
        "Stripe-Signature": (await _signature(payload))})
    assert tampered.status_code == 400

    # an unpaid first invoice must not grant the plan
    assert (await deliver(owner.client, payload)).json() == {"status": "processed"}
    body = (await owner.get(owner.ws("/billing"))).json()
    assert body["plan"]["key"] == "free" and body["subscription"]["status"] == "incomplete"

    sub = stripe.subscriptions[completed["subscription"]]
    sub["status"] = "active"
    await deliver(owner.client, event("customer.subscription.updated", sub))
    assert (await owner.get(owner.ws("/billing"))).json()["plan"]["key"] == "professional"

    # a price we do not sell changes nothing
    foreign = dict(sub, items={"data": [{"id": "si_x", "price": {"id": "price_other", "lookup_key": None}}]})
    await deliver(owner.client, event("customer.subscription.updated", foreign))
    assert (await owner.get(owner.ws("/billing"))).json()["plan"]["key"] == "professional"

    sub["status"] = "past_due"  # Stripe is retrying the card: access continues
    await deliver(owner.client, event("customer.subscription.updated", sub))
    body = (await owner.get(owner.ws("/billing"))).json()
    assert body["plan"]["key"] == "professional" and body["subscription"]["status"] == "past_due"
    sub["status"] = "unpaid"
    await deliver(owner.client, event("customer.subscription.updated", sub))
    assert (await owner.get(owner.ws("/billing"))).json()["plan"]["key"] == "free"


async def _signature(payload: bytes) -> str:
    from omnidesk.billing.stripe import sign

    return sign(payload, WEBHOOK_SECRET)
