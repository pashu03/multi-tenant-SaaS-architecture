# Billing, plans & usage — design and API contract

Every workspace has exactly one subscription. Plans, prices and limits live in the `plans` table (not in
code). Paid plans are sold through **Stripe Checkout**; payment state is owned by Stripe and mirrored onto
our `subscriptions` row by **signature-verified, idempotent webhooks**.

## How a paid plan is bought

1. An owner picks a plan on **Billing** → `POST /billing/checkout` → the API creates (once) a Stripe
   customer for the workspace and a Checkout Session, and returns its `url`.
2. The browser goes to Stripe's hosted page; card details never touch OmniDesk.
3. Stripe calls `POST /api/v1/billing/stripe/webhook` (`checkout.session.completed`,
   `customer.subscription.*`, `invoice.payment_failed`). Only then does the plan change.
4. Stripe redirects back to `/w/{id}/billing?checkout=success` (or `?checkout=cancelled`).

Switching between paid plans updates the existing Stripe subscription's price with proration (no second
checkout). Cancelling schedules the end of the subscription at the period end; when Stripe ends it, the
workspace returns to **Free**. Payment method, invoices and receipts are handled in Stripe's **Customer
Portal** (`POST /billing/portal`).

| Stripe status | Effect |
|---|---|
| `active`, `trialing` | Plan applies |
| `past_due` | Plan still applies while Stripe retries the card; owners are notified and emailed on `invoice.payment_failed` |
| `incomplete` | First payment not done — **plan is not granted** |
| `canceled`, `unpaid`, `incomplete_expired` | Back to Free |

**Downgrades never delete data.** If a workspace is over a limit after a downgrade, existing items keep
working, but creating new ones is refused (`402 plan_limit`) until usage is under the limit.

**Enterprise** is not sold online (`422 contact_sales`); a platform administrator assigns it (audited).

## Configuration

| Variable | Purpose |
|---|---|
| `STRIPE_SECRET_KEY` | `sk_test_…` (test mode) or `sk_live_…` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` from the Stripe dashboard webhook endpoint, or printed by `stripe listen` |
| `STRIPE_API_BASE` | Default `https://api.stripe.com` |

Both keys are required; without them Billing is read-only (plans and usage) and checkout returns
`503 billing_disabled`. After setting them, create the Stripe products/prices once:

```bash
cd apps/api && uv run python -m omnidesk.cli stripe-sync
```

Local webhooks: `stripe listen --forward-to localhost:8000/api/v1/billing/stripe/webhook` (use the
`whsec_…` it prints). In production add an endpoint in the Stripe dashboard for the events above.

## API

Base path `/api/v1/workspaces/{workspace_id}/billing`. Read: `billing.read` (owner, admin). Changes:
`billing.manage` (owner only).

`Billing`
```json
{ "plan": Plan, "stripe_enabled": true, "can_manage": true,
  "subscription": { "status": "active", "managed_by": "stripe|internal", "current_period_end": "…"|null,
                    "cancel_at_period_end": false, "has_billing_account": true },
  "usage": [{ "key": "ai_credits_monthly", "label": "AI requests", "used": 12, "limit": 100, "period": "month|day|total" }] }
```
Usage keys: `ai_credits_monthly`, `workflow_runs_monthly`, `tool_executions_daily`, `mcp_servers`,
`connected_apps`, `members_per_workspace`, `knowledge_documents`, `knowledge_storage_mb`, `workspaces`
(owned by the workspace owner). `limit: null` = unlimited.

| Method & path | Body | Success / errors |
|---|---|---|
| `GET ""` | – | `200 Billing` |
| `GET /invoices` | – | `200 [{ id, number, status, amount_due, amount_paid, currency, created, hosted_invoice_url, invoice_pdf }]` (empty without Stripe) |
| `POST /checkout` | `{ plan_key }` | `200 { status: "checkout", url }` → redirect the browser; or `{ status: "updated", url: null }` when an existing subscription was switched. `422 contact_sales / plan_free / unknown_plan / price_missing`, `409 already_on_plan`, `503 billing_disabled / stripe_error` |
| `POST /portal` | – | `200 { url }`; `409 no_billing_account` |
| `POST /cancel` / `POST /resume` | – | `200 Billing` (cancel at period end / undo); `409 no_subscription` |
| `POST /api/v1/billing/stripe/webhook` | Stripe event | `200 { status: "processed" \| "duplicate" }`; `400 invalid_signature` |

Plans (public): `GET /api/v1/plans`.

## Security

* Webhooks are authenticated only by the `Stripe-Signature` HMAC-SHA256 (5-minute tolerance) and processed
  once per event id (`billing_events`); failures are recorded and Stripe retries.
* The plan is changed only by verified Stripe data or an audited admin assignment — never by the browser.
* Every change is in the workspace audit log (`billing.checkout_started`, `billing.plan_changed`,
  `billing.cancel_scheduled`, `billing.plan_assigned`) and owners get a `billing` notification.
