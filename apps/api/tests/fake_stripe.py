"""An in-memory stand-in for the Stripe REST API (test-only, plugged in through httpx.MockTransport).

It implements just the endpoints OmniDesk calls, with Stripe's object shapes, so the billing service can be
exercised end to end: form-encoded requests in, JSON objects out, subscriptions that change state.
"""

from __future__ import annotations

import itertools
import json
import time
from typing import Any
from urllib.parse import parse_qsl

import httpx

from omnidesk.billing.stripe import sign

WEBHOOK_SECRET = "whsec_test_secret"
API_KEY = "sk_test_fake"


class FakeStripe:
    def __init__(self) -> None:
        self._ids = itertools.count(1)
        self.customers: dict[str, dict[str, Any]] = {}
        self.products: dict[str, dict[str, Any]] = {}
        self.prices: dict[str, dict[str, Any]] = {}
        self.sessions: dict[str, dict[str, Any]] = {}
        self.subscriptions: dict[str, dict[str, Any]] = {}
        self.invoices: list[dict[str, Any]] = []
        self.requests: list[tuple[str, str, dict[str, str]]] = []

    def _id(self, prefix: str) -> str:
        return f"{prefix}_{next(self._ids):04d}"

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)

    # ---- request handling -------------------------------------------------------------------
    def handle(self, request: httpx.Request) -> httpx.Response:
        if request.headers.get("authorization") != f"Bearer {API_KEY}":
            return httpx.Response(401, json={"error": {"type": "invalid_request_error", "message": "Invalid key"}})
        fields = dict(parse_qsl(request.content.decode())) if request.method == "POST" else dict(
            request.url.params.multi_items())
        path = request.url.path
        self.requests.append((request.method, path, fields))
        if request.method == "POST" and "idempotency-key" not in request.headers:
            return httpx.Response(400, json={"error": {"message": "missing idempotency key"}})
        try:
            body = self._route(request.method, path, fields)
        except KeyError as exc:
            return httpx.Response(404, json={"error": {"type": "invalid_request_error", "code": "resource_missing",
                                                       "message": f"No such object: {exc}"}})
        return httpx.Response(200, json=body)

    def _route(self, method: str, path: str, f: dict[str, str]) -> dict[str, Any]:
        parts = path.strip("/").split("/")[1:]  # drop "v1"
        if parts == ["customers"] and method == "POST":
            cid = self._id("cus")
            self.customers[cid] = {"id": cid, "object": "customer", "email": f.get("email"), "name": f.get("name"),
                                   "metadata": {"workspace_id": f.get("metadata[workspace_id]")}}
            return self.customers[cid]
        if parts == ["prices"] and method == "GET":
            keys = {v for k, v in f.items() if k.startswith("lookup_keys[")}
            return {"object": "list", "data": [p for p in self.prices.values() if p["lookup_key"] in keys]}
        if parts == ["products"] and method == "POST":
            pid = self._id("prod")
            self.products[pid] = {"id": pid, "name": f["name"], "metadata": {"plan_key": f.get("metadata[plan_key]")}}
            return self.products[pid]
        if parts == ["prices"] and method == "POST":
            for price in self.prices.values():  # transfer_lookup_key
                if price["lookup_key"] == f.get("lookup_key"):
                    price["lookup_key"] = None
            pid = self._id("price")
            self.prices[pid] = {"id": pid, "object": "price", "product": f["product"],
                                "unit_amount": int(f["unit_amount"]), "currency": f["currency"],
                                "lookup_key": f.get("lookup_key"), "recurring": {"interval": "month"}}
            return self.prices[pid]
        if parts == ["checkout", "sessions"] and method == "POST":
            sid = self._id("cs")
            self.sessions[sid] = {"id": sid, "object": "checkout.session", "mode": f["mode"],
                                  "customer": f["customer"], "client_reference_id": f["client_reference_id"],
                                  "price": f["line_items[0][price]"], "success_url": f["success_url"],
                                  "metadata": {"workspace_id": f["metadata[workspace_id]"],
                                               "plan_key": f["metadata[plan_key]"]},
                                  "url": f"https://checkout.stripe.test/c/{sid}", "subscription": None}
            return self.sessions[sid]
        if parts == ["billing_portal", "sessions"] and method == "POST":
            self.customers[f["customer"]]
            return {"id": self._id("bps"), "url": f"https://billing.stripe.test/p/{f['customer']}"}
        if parts[:1] == ["subscriptions"] and len(parts) == 2:
            sub = self.subscriptions[parts[1]]
            if method == "POST":
                if "items[0][price]" in f:
                    sub["items"]["data"][0]["price"] = self.prices[f["items[0][price]"]]
                if "cancel_at_period_end" in f:
                    sub["cancel_at_period_end"] = f["cancel_at_period_end"] == "true"
            return sub
        if parts == ["invoices"] and method == "GET":
            return {"object": "list", "data": [i for i in self.invoices if i["customer"] == f.get("customer")]}
        raise KeyError(path)

    # ---- simulated customer actions ----------------------------------------------------------
    def complete_checkout(self, session_id: str, *, status: str = "active") -> dict[str, Any]:
        """The customer pays on the hosted page: Stripe creates the subscription."""
        session = self.sessions[session_id]
        now = int(time.time())
        sub_id = self._id("sub")
        self.subscriptions[sub_id] = {
            "id": sub_id, "object": "subscription", "customer": session["customer"], "status": status,
            "cancel_at_period_end": False, "metadata": dict(session["metadata"]) | {},
            "items": {"object": "list", "data": [{
                "id": self._id("si"), "price": self.prices[session["price"]],
                "current_period_start": now, "current_period_end": now + 30 * 86400}]},
        }
        session["subscription"] = sub_id
        session["status"] = "complete"
        return session


def event(event_type: str, obj: dict[str, Any], event_id: str | None = None) -> bytes:
    return json.dumps({"id": event_id or f"evt_{time.time_ns()}", "object": "event", "type": event_type,
                       "data": {"object": obj}}).encode()


async def deliver(client: httpx.AsyncClient, payload: bytes, *, secret: str = WEBHOOK_SECRET,
                  timestamp: int | None = None) -> httpx.Response:
    return await client.post("/api/v1/billing/stripe/webhook", content=payload, headers={
        "Stripe-Signature": sign(payload, secret, timestamp), "Content-Type": "application/json"})
