"""A small Stripe REST client and webhook signature verification.

Stripe's API is form-encoded with bracketed keys (`line_items[0][price]=...`). Talking to it directly with
httpx keeps the dependency surface small and lets tests substitute a transport; production always calls
the real Stripe API (`STRIPE_API_BASE`, default https://api.stripe.com).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
import uuid
from typing import Any
from urllib.parse import urlencode

import httpx

API_VERSION = "2025-03-31.basil"


class StripeError(Exception):
    def __init__(self, message: str, *, status: int | None = None, code: str | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code


class InvalidSignature(Exception):
    pass


def encode(data: dict[str, Any], prefix: str = "") -> list[tuple[str, str]]:
    """Flatten nested dicts/lists into Stripe's bracketed form fields."""
    out: list[tuple[str, str]] = []
    for key, value in data.items():
        name = f"{prefix}[{key}]" if prefix else str(key)
        if value is None:
            continue
        if isinstance(value, dict):
            out.extend(encode(value, name))
        elif isinstance(value, list | tuple):
            for i, item in enumerate(value):
                if isinstance(item, dict):
                    out.extend(encode(item, f"{name}[{i}]"))
                else:
                    out.append((f"{name}[{i}]", _scalar(item)))
        else:
            out.append((name, _scalar(value)))
    return out


def _scalar(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def verify_signature(payload: bytes, header: str, secret: str, *, tolerance: int = 300,
                     now: float | None = None) -> dict[str, Any]:
    """Verify a `Stripe-Signature` header (t=..., v1=...) and return the parsed event."""
    timestamp: int | None = None
    signatures: list[str] = []
    for part in header.split(","):
        key, _, value = part.strip().partition("=")
        if key == "t":
            try:
                timestamp = int(value)
            except ValueError:
                raise InvalidSignature("bad timestamp") from None
        elif key == "v1":
            signatures.append(value)
    if timestamp is None or not signatures:
        raise InvalidSignature("missing timestamp or v1 signature")
    expected = hmac.new(secret.encode(), f"{timestamp}.".encode() + payload, hashlib.sha256).hexdigest()
    if not any(hmac.compare_digest(expected, sig) for sig in signatures):
        raise InvalidSignature("signature mismatch")
    if abs((now if now is not None else time.time()) - timestamp) > tolerance:
        raise InvalidSignature("timestamp outside tolerance")
    try:
        event = json.loads(payload)
    except ValueError:
        raise InvalidSignature("payload is not JSON") from None
    if not isinstance(event, dict) or "id" not in event or "type" not in event:
        raise InvalidSignature("payload is not an event")
    return event


def sign(payload: bytes, secret: str, timestamp: int | None = None) -> str:
    """Build a Stripe-Signature header (used by tests and local tooling)."""
    t = int(time.time()) if timestamp is None else timestamp
    sig = hmac.new(secret.encode(), f"{t}.".encode() + payload, hashlib.sha256).hexdigest()
    return f"t={t},v1={sig}"


class StripeClient:
    def __init__(self, api_key: str, *, base_url: str = "https://api.stripe.com",
                 http: httpx.AsyncClient | None = None) -> None:
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.http = http or httpx.AsyncClient(timeout=20)

    async def close(self) -> None:
        await self.http.aclose()

    async def request(self, method: str, path: str, data: dict[str, Any] | None = None, *,
                      idempotency_key: str | None = None) -> dict[str, Any]:
        headers = {"Authorization": f"Bearer {self.api_key}", "Stripe-Version": API_VERSION}
        fields = encode(data or {})
        try:
            if method == "GET":
                response = await self.http.get(f"{self.base_url}{path}", params=fields, headers=headers)
            else:
                headers["Idempotency-Key"] = idempotency_key or uuid.uuid4().hex
                headers["Content-Type"] = "application/x-www-form-urlencoded"
                response = await self.http.request(method, f"{self.base_url}{path}", content=urlencode(fields),
                                                   headers=headers)
        except httpx.HTTPError as exc:
            raise StripeError(f"Could not reach Stripe: {type(exc).__name__}") from exc
        try:
            body = response.json()
        except ValueError:
            body = {}
        if response.status_code >= 400:
            error = body.get("error") or {} if isinstance(body, dict) else {}
            raise StripeError(error.get("message") or f"Stripe returned HTTP {response.status_code}",
                              status=response.status_code, code=error.get("code") or error.get("type"))
        return body if isinstance(body, dict) else {}

    # ---- resources ---------------------------------------------------------------------------
    async def create_customer(self, *, email: str, name: str, workspace_id: str) -> dict[str, Any]:
        return await self.request("POST", "/v1/customers", {
            "email": email, "name": name, "metadata": {"workspace_id": workspace_id}},
            idempotency_key=f"customer-{workspace_id}")

    async def create_checkout_session(self, *, customer: str, price: str, workspace_id: str, plan_key: str,
                                      success_url: str, cancel_url: str) -> dict[str, Any]:
        return await self.request("POST", "/v1/checkout/sessions", {
            "mode": "subscription", "customer": customer, "client_reference_id": workspace_id,
            "line_items": [{"price": price, "quantity": 1}],
            "success_url": success_url, "cancel_url": cancel_url, "allow_promotion_codes": True,
            "metadata": {"workspace_id": workspace_id, "plan_key": plan_key},
            "subscription_data": {"metadata": {"workspace_id": workspace_id}},
        })

    async def create_portal_session(self, *, customer: str, return_url: str) -> dict[str, Any]:
        return await self.request("POST", "/v1/billing_portal/sessions", {"customer": customer,
                                                                           "return_url": return_url})

    async def get_subscription(self, subscription_id: str) -> dict[str, Any]:
        return await self.request("GET", f"/v1/subscriptions/{subscription_id}")

    async def update_subscription(self, subscription_id: str, data: dict[str, Any]) -> dict[str, Any]:
        return await self.request("POST", f"/v1/subscriptions/{subscription_id}", data)

    async def list_invoices(self, *, customer: str, limit: int = 12) -> list[dict[str, Any]]:
        body = await self.request("GET", "/v1/invoices", {"customer": customer, "limit": limit})
        return list(body.get("data") or [])

    async def prices_by_lookup_key(self, keys: list[str]) -> list[dict[str, Any]]:
        body = await self.request("GET", "/v1/prices", {"lookup_keys": keys, "active": True, "limit": 100})
        return list(body.get("data") or [])

    async def create_product(self, *, name: str, description: str, plan_key: str) -> dict[str, Any]:
        return await self.request("POST", "/v1/products", {
            "name": f"OmniDesk {name}", "description": description or None, "metadata": {"plan_key": plan_key}})

    async def create_price(self, *, product: str, amount_cents: int, currency: str,
                           lookup_key: str) -> dict[str, Any]:
        return await self.request("POST", "/v1/prices", {
            "product": product, "unit_amount": amount_cents, "currency": currency,
            "recurring": {"interval": "month"}, "lookup_key": lookup_key, "transfer_lookup_key": True})
