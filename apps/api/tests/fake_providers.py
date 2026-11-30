"""In-process fakes of the provider HTTP APIs (GitHub, Google, LinkedIn, Telegram) for connector tests.

Requests are answered from a route table keyed by (method, URL prefix). Every request is recorded so
tests can assert exactly what OmniDesk sent to the provider. Tests add or override routes per case.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import parse_qs

import httpx

Handler = Callable[[httpx.Request], httpx.Response]


def ok(body: Any, status: int = 200, headers: dict[str, str] | None = None) -> httpx.Response:
    return httpx.Response(status, json=body, headers=headers)


@dataclass
class Recorded:
    method: str
    url: str
    headers: dict[str, str]
    body: bytes

    def json(self) -> Any:
        return json.loads(self.body)

    def form(self) -> dict[str, str]:
        return {k: v[0] for k, v in parse_qs(self.body.decode()).items()}


@dataclass
class FakeProviders:
    routes: list[tuple[str, str, Handler]] = field(default_factory=list)
    calls: list[Recorded] = field(default_factory=list)

    def reset(self) -> None:
        self.routes.clear()
        self.calls.clear()
        self.install_defaults()

    def on(self, method: str, url_prefix: str, handler: Handler | Any) -> None:
        """Newest route wins. `handler` may be a callable or a static JSON body."""
        if isinstance(handler, httpx.Response):
            fn: Handler = lambda _req, resp=handler: resp  # noqa: E731
        elif callable(handler):
            fn = handler
        else:
            fn = lambda _req, body=handler: ok(body)  # noqa: E731
        self.routes.insert(0, (method.upper(), url_prefix, fn))

    def find(self, method: str, url_prefix: str) -> list[Recorded]:
        return [c for c in self.calls if c.method == method.upper() and c.url.startswith(url_prefix)]

    def handle(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        self.calls.append(Recorded(request.method, url, dict(request.headers), request.content))
        for method, prefix, fn in self.routes:
            if request.method == method and url.startswith(prefix):
                return fn(request)
        return httpx.Response(404, json={"message": f"no fake route for {request.method} {url}"})

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)

    def install_defaults(self) -> None:
        # OAuth token endpoints
        self.on("POST", "https://github.com/login/oauth/access_token",
                {"access_token": "gho_test_access", "token_type": "bearer",
                 "scope": "notifications,read:user,repo,user:email"})
        self.on("POST", "https://oauth2.googleapis.com/token", _google_token)
        self.on("POST", "https://oauth2.googleapis.com/revoke", {})
        self.on("POST", "https://www.linkedin.com/oauth/v2/accessToken",
                {"access_token": "li_access", "expires_in": 5184000,
                 "scope": "email,openid,profile,w_member_social"})
        self.on("POST", "https://www.linkedin.com/oauth/v2/revoke", {})
        self.on("DELETE", "https://api.github.com/applications/", lambda _r: httpx.Response(204))
        # identities
        self.on("GET", "https://api.github.com/user", {"id": 4242, "login": "prasad-dev", "name": "Prasad"})
        self.on("GET", "https://openidconnect.googleapis.com/v1/userinfo",
                {"sub": "g-1001", "email": "prasad@example.com", "name": "Prasad"})
        self.on("GET", "https://api.linkedin.com/v2/userinfo",
                {"sub": "li-abc", "name": "Prasad N", "email": "prasad@example.com"})
        self.on("POST", "https://api.telegram.org/bot", _telegram)


def _google_token(request: httpx.Request) -> httpx.Response:
    form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
    if form.get("grant_type") == "refresh_token":
        return ok({"access_token": "ya29.refreshed", "expires_in": 3599, "token_type": "Bearer"})
    scope = form.get("_scope_override") or (
        "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile "
        "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose "
        "https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events "
        "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets")
    return ok({"access_token": "ya29.first", "refresh_token": "1//refresh", "expires_in": 3599,
               "token_type": "Bearer", "scope": scope})


TELEGRAM_TOKEN = "123456789:AAH" + "x" * 32
TELEGRAM_TOKEN_2 = "987654321:BBH" + "y" * 32


def _telegram(request: httpx.Request) -> httpx.Response:
    path = request.url.path  # /bot<token>/<method>
    token, method = path[len("/bot"):].split("/", 1)
    if token not in (TELEGRAM_TOKEN, TELEGRAM_TOKEN_2):
        return httpx.Response(404, json={"ok": False, "error_code": 404, "description": "Not Found"})
    bot_id = int(token.split(":")[0])
    if method == "getMe":
        return ok({"ok": True, "result": {"id": bot_id, "is_bot": True, "first_name": "Desk Bot",
                                          "username": f"desk_bot_{bot_id}"}})
    if method == "getUpdates":
        return ok({"ok": True, "result": [
            {"update_id": 1, "message": {"message_id": 10, "date": 1700000000, "text": "hello bot",
                                         "chat": {"id": 555, "type": "private", "first_name": "Sahil"},
                                         "from": {"id": 555, "first_name": "Sahil"}}}]})
    if method == "sendMessage":
        body = json.loads(request.content)
        return ok({"ok": True, "result": {"message_id": 11, "chat": {"id": body["chat_id"], "type": "private"},
                                          "text": body["text"]}})
    return ok({"ok": False, "description": "method not faked"}, status=400)
