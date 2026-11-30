"""Phase 3 app connections: OAuth/token connect, tool execution, approvals, refresh, privacy, disconnect.

Provider APIs are replaced by in-process fakes (tests/fake_providers.py) that record every request, so
these tests verify exactly what OmniDesk sends to GitHub, Google, LinkedIn and Telegram.
"""

from __future__ import annotations

import base64
import email
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from sqlalchemy import func, select

from omnidesk.integrations.oauth import GitHubConnectClient, GoogleConnectClient, LinkedInConnectClient
from omnidesk.models import Secret
from tests.conftest import token_from
from tests.fake_providers import TELEGRAM_TOKEN, TELEGRAM_TOKEN_2, FakeProviders, ok

PROVIDER = {"github": "github", "gmail": "google", "google_calendar": "google", "google_drive": "google",
            "google_sheets": "google", "linkedin": "linkedin"}


@pytest.fixture
def providers(services: Any, fake_providers: FakeProviders, monkeypatch: pytest.MonkeyPatch) -> FakeProviders:
    """Configure OAuth clients for all providers, backed by the fake provider APIs."""
    fake_providers.reset()
    http = services.connections.http
    monkeypatch.setattr(services.connections, "oauth", {
        "google": GoogleConnectClient("google-cid", "google-secret", http, 5),
        "github": GitHubConnectClient("github-cid", "github-secret", http, 5),
        "linkedin": LinkedInConnectClient("li-cid", "li-secret", http, 5),
    })
    return fake_providers


async def _authorize(user: Any, key: str) -> dict[str, list[str]]:
    r = await user.post(user.ws(f"/connections/{key}/authorize"))
    assert r.status_code == 200, r.text
    return parse_qs(urlparse(r.json()["authorization_url"]).query)


async def _connect(user: Any, key: str, *, code: str = "auth-code") -> dict[str, list[str]]:
    query = await _authorize(user, key)
    r = await user.get(f"/api/v1/connections/oauth/{PROVIDER[key]}/callback",
                       params={"code": code, "state": query["state"][0]})
    assert r.status_code == 302, r.text
    location = urlparse(r.headers["location"])
    assert location.path == f"/w/{user.workspace_id}/applications"
    return parse_qs(location.query)


async def _connection(user: Any, key: str) -> dict[str, Any]:
    items = (await user.get(user.ws("/connections"))).json()
    return next(c for c in items if c["connector_key"] == key)


async def _tools(user: Any, connection_id: str) -> dict[str, dict[str, Any]]:
    r = await user.get(user.ws(f"/connections/{connection_id}/tools"))
    assert r.status_code == 200, r.text
    return {t["name"]: t for t in r.json()}


async def _run(user: Any, connection_id: str, tool_id: str, arguments: dict[str, Any]) -> httpx.Response:
    return await user.post(user.ws(f"/connections/{connection_id}/tools/{tool_id}/execute"),
                           json={"arguments": arguments})


async def _team_with_member(owner: Any, member: Any, services: Any, role: str = "member") -> str:
    ws = (await owner.post("/api/v1/workspaces", json={"name": "Shared Team"})).json()["id"]
    await owner.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": member.email, "role": role})
    token = token_from(services.email.outbox[-1].text, "/invite/")
    assert (await member.post(f"/api/v1/invitations/{token}/accept")).status_code == 200
    owner.workspace_id = member.workspace_id = ws
    return str(ws)


# ---- catalogue -------------------------------------------------------------------
async def test_catalog_lists_priority_apps_first_with_real_availability(make_user: Any, services: Any) -> None:
    user = await make_user()
    items = (await user.get("/api/v1/integrations/catalog")).json()
    assert [i["key"] for i in items[:7]] == ["github", "gmail", "linkedin", "google_calendar", "google_drive",
                                             "google_sheets", "telegram"]
    by_key = {i["key"]: i for i in items}
    assert all(by_key[k]["priority"] and by_key[k]["status"] == "available" for k in PROVIDER)
    # Test settings configure no OAuth clients: OAuth apps aren't connectable, Telegram (token) is.
    assert by_key["github"]["connectable"] is False and "GITHUB_CLIENT_ID" in by_key["github"]["setup_hint"]
    assert by_key["telegram"]["connectable"] is True and by_key["telegram"]["setup_hint"] is None
    assert by_key["slack"]["priority"] is False and by_key["slack"]["status"] == "in_development"
    r = await user.post(user.ws("/connections/github/authorize"))
    assert r.status_code == 409 and r.json()["code"] == "connector_not_configured"


# ---- GitHub: full OAuth flow, read + approval-gated write ----------------------------
async def test_github_connect_run_and_approval_flow(make_user: Any, providers: FakeProviders,
                                                    services: Any) -> None:
    user = await make_user()
    query = await _authorize(user, "github")
    assert query["client_id"] == ["github-cid"] and query["code_challenge_method"] == ["S256"]
    assert set(query["scope"][0].split()) == {"repo", "read:user", "user:email", "notifications"}
    assert query["redirect_uri"] == ["http://localhost:3000/api/v1/connections/oauth/github/callback"]

    result = await _connect(user, "github")
    assert result == {"connected": ["github"]}
    exchange = providers.find("POST", "https://github.com/login/oauth/access_token")[-1].form()
    assert exchange["code"] == "auth-code" and len(exchange["code_verifier"]) >= 43  # PKCE verifier sent

    conn = await _connection(user, "github")
    assert conn["account_label"] == "@prasad-dev" and conn["status"] == "active" and conn["is_mine"] is True
    assert conn["tool_count"] == 7 and conn["enabled_tool_count"] == 7
    assert "gho_test_access" not in str(conn)  # tokens never leave the server

    tools = await _tools(user, conn["id"])
    assert tools["list_repositories"]["policy"] == "allow"
    assert tools["create_issue"]["policy"] == "require_approval"
    assert tools["list_repositories"]["qualified_name"] == "github__list_repositories"

    providers.on("GET", "https://api.github.com/user/repos", [
        {"full_name": "prasad/omnidesk", "private": True, "description": "x", "stargazers_count": 3,
         "html_url": "https://github.com/prasad/omnidesk", "updated_at": "2026-11-29T00:00:00Z"}])
    r = await _run(user, conn["id"], tools["list_repositories"]["id"], {"per_page": 5})
    assert r.status_code == 200, r.text
    run = r.json()
    assert run["status"] == "succeeded" and run["connection_id"] == conn["id"] and run["server_id"] is None
    assert run["result"]["structured_content"]["repositories"][0]["full_name"] == "prasad/omnidesk"
    sent = providers.find("GET", "https://api.github.com/user/repos")[-1]
    assert sent.headers["authorization"] == "Bearer gho_test_access" and "per_page=5" in sent.url

    # Writes wait for the owner's confirmation; nothing is sent to GitHub until then.
    providers.on("POST", "https://api.github.com/repos/prasad/omnidesk/issues",
                 lambda req: ok({"number": 7, "title": "Bug", "state": "open", "html_url": "u"}, 201))
    r = await _run(user, conn["id"], tools["create_issue"]["id"], {"repo": "prasad/omnidesk", "title": "Bug"})
    assert r.status_code == 202 and r.json()["status"] == "pending_approval"
    assert providers.find("POST", "https://api.github.com/repos/") == []
    r = await user.post(user.ws(f"/mcp/executions/{r.json()['id']}/approve"))
    assert r.status_code == 200 and r.json()["status"] == "succeeded", r.text
    assert providers.find("POST", "https://api.github.com/repos/prasad/omnidesk/issues")[-1].json() == {"title": "Bug"}

    # Schema validation happens before anything runs.
    r = await _run(user, conn["id"], tools["get_issue"]["id"], {"repo": "../../etc", "number": 1})
    assert r.status_code == 422 and r.json()["code"] == "invalid_arguments"

    audit = (await user.get(user.ws("/audit-logs"))).json()["items"]
    assert {"integration.connected", "mcp.tool.approved"} <= {a["action"] for a in audit}


async def test_oauth_callback_rejects_bad_state_and_denial(make_user: Any, providers: FakeProviders) -> None:
    user = await make_user()
    await _authorize(user, "github")
    r = await user.get("/api/v1/connections/oauth/github/callback", params={"code": "c", "state": "forged"})
    assert parse_qs(urlparse(r.headers["location"]).query)["connect_error"] == ["oauth_state_invalid"]

    query = await _authorize(user, "github")
    r = await user.get("/api/v1/connections/oauth/github/callback",
                       params={"error": "access_denied", "state": query["state"][0]})
    assert parse_qs(urlparse(r.headers["location"]).query)["connect_error"] == ["oauth_denied"]

    # A callback without the browser's signed state cookie (e.g. replayed elsewhere) is refused.
    query = await _authorize(user, "github")
    user.client.cookies.delete("od_connect", path="/api/v1/connections/oauth")
    r = await user.get("/api/v1/connections/oauth/github/callback", params={"code": "c", "state": query["state"][0]})
    assert r.headers["location"].endswith("/app")
    assert (await user.get(user.ws("/connections"))).json() == []
    assert providers.find("POST", "https://github.com/login/oauth/access_token") == []


async def test_missing_permissions_are_reported(make_user: Any, providers: FakeProviders) -> None:
    user = await make_user()
    providers.on("POST", "https://oauth2.googleapis.com/token", ok({
        "access_token": "ya29.partial", "refresh_token": "r", "expires_in": 3599,
        "scope": "openid https://www.googleapis.com/auth/gmail.readonly"}))
    assert (await _connect(user, "gmail"))["connect_error"] == ["missing_permissions"]
    assert (await user.get(user.ws("/connections"))).json() == []


# ---- Google: refresh, expiry, Gmail send, Sheets ------------------------------------
async def test_google_token_refresh_and_expiry(make_user: Any, providers: FakeProviders, services: Any) -> None:
    user = await make_user()
    providers.on("POST", "https://oauth2.googleapis.com/token", lambda req: (
        ok({"access_token": "ya29.refreshed", "expires_in": 3599})
        if "grant_type=refresh_token" in req.content.decode()
        else ok({"access_token": "ya29.stale", "refresh_token": "1//refresh", "expires_in": 30,
                 "scope": "openid https://www.googleapis.com/auth/calendar.readonly "
                          "https://www.googleapis.com/auth/calendar.events"})))
    assert (await _connect(user, "google_calendar")) == {"connected": ["google_calendar"]}
    conn = await _connection(user, "google_calendar")
    tools = await _tools(user, conn["id"])
    providers.on("GET", "https://www.googleapis.com/calendar/v3/users/me/calendarList",
                 {"items": [{"id": "primary@example.com", "summary": "Prasad", "primary": True}]})

    # The access token expires within the refresh margin, so OmniDesk refreshes before calling Google.
    r = await _run(user, conn["id"], tools["list_calendars"]["id"], {})
    assert r.json()["status"] == "succeeded", r.text
    refresh = [c.form() for c in providers.find("POST", "https://oauth2.googleapis.com/token")
               if c.form().get("grant_type") == "refresh_token"]
    assert refresh and refresh[-1]["refresh_token"] == "1//refresh"
    call = providers.find("GET", "https://www.googleapis.com/calendar/v3/users/me/calendarList")[-1]
    assert call.headers["authorization"] == "Bearer ya29.refreshed"

    # Google revokes the grant: the call fails, the refresh fails, and the connection is marked expired.
    providers.on("GET", "https://www.googleapis.com/calendar/v3/users/me/calendarList",
                 lambda req: httpx.Response(401, json={"error": {"message": "Invalid Credentials"}}))
    providers.on("POST", "https://oauth2.googleapis.com/token",
                 lambda req: httpx.Response(400, json={"error": "invalid_grant"}))
    r = await _run(user, conn["id"], tools["list_calendars"]["id"], {})
    assert r.json()["status"] == "failed" and r.json()["error"]["code"] == "auth_failed"
    assert (await _connection(user, "google_calendar"))["status"] == "expired"
    r = await _run(user, conn["id"], tools["list_calendars"]["id"], {})
    assert r.status_code == 409 and r.json()["code"] == "connection_expired"
    # Reconnecting the same account reactivates the existing connection instead of duplicating it.
    providers.reset()
    assert (await _connect(user, "google_calendar")) == {"connected": ["google_calendar"]}
    items = (await user.get(user.ws("/connections"))).json()
    assert len(items) == 1 and items[0]["status"] == "active" and items[0]["id"] == conn["id"]


async def test_gmail_send_builds_safe_message(make_user: Any, providers: FakeProviders) -> None:
    user = await make_user()
    await _connect(user, "gmail")
    conn = await _connection(user, "gmail")
    tools = await _tools(user, conn["id"])
    assert tools["send_email"]["policy"] == "require_approval" and tools["search_emails"]["policy"] == "allow"
    gmail = "https://gmail.googleapis.com/gmail/v1/users/me"
    providers.on("GET", f"{gmail}/profile", {"emailAddress": "prasad@example.com"})
    providers.on("POST", f"{gmail}/messages/send", {"id": "m1", "threadId": "t1"})

    # Auto-run for this test: switch the action to "allow" (the owner's choice).
    r = await user.patch(user.ws(f"/connections/{conn['id']}/tools/{tools['send_email']['id']}"),
                         json={"policy": "allow"})
    assert r.status_code == 200 and r.json()["policy"] == "allow"
    r = await _run(user, conn["id"], tools["send_email"]["id"],
                   {"to": ["sahil@example.com"], "subject": "Hi", "body": "Hello from OmniDesk"})
    assert r.json()["status"] == "succeeded", r.text
    raw = providers.find("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send")[-1].json()["raw"]
    message = email.message_from_bytes(base64.urlsafe_b64decode(raw))
    assert message["To"] == "sahil@example.com" and message["Subject"] == "Hi"
    assert message["From"] == "prasad@example.com"

    # Header injection through the subject is rejected before anything is sent.
    sends = len(providers.find("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"))
    r = await _run(user, conn["id"], tools["send_email"]["id"],
                   {"to": "sahil@example.com", "subject": "Hi\r\nBcc: victim@example.com", "body": "x"})
    assert r.json()["status"] == "failed" and r.json()["error"]["code"] == "invalid_arguments"
    assert len(providers.find("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send")) == sends


async def test_provider_rate_limit_is_reported(make_user: Any, providers: FakeProviders) -> None:
    user = await make_user()
    await _connect(user, "google_sheets")
    conn = await _connection(user, "google_sheets")
    tools = await _tools(user, conn["id"])
    sheet = "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0"
    providers.on("GET", "https://sheets.googleapis.com/v4/spreadsheets/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/values/",
                 lambda req: httpx.Response(429, json={"error": {"message": "quota"}}, headers={"Retry-After": "30"}))
    r = await _run(user, conn["id"], tools["read_range"]["id"], {"spreadsheet": sheet, "range": "Sheet1!A1:B2"})
    body = r.json()
    assert body["status"] == "failed" and body["error"]["code"] == "rate_limited"
    assert "Retry after 30s" in body["error"]["message"]
    # The spreadsheet URL was reduced to its id, and the A1 range was URL-encoded.
    assert providers.find("GET", "https://sheets.googleapis.com/")[-1].url.endswith("/values/Sheet1%21A1%3AB2")


# ---- LinkedIn ---------------------------------------------------------------------
async def test_linkedin_publishes_as_the_connected_member(make_user: Any, providers: FakeProviders) -> None:
    user = await make_user()
    query = await _authorize(user, "linkedin")
    assert "code_challenge" not in query and set(query["scope"][0].split()) == {
        "openid", "profile", "email", "w_member_social"}
    await _connect(user, "linkedin")
    conn = await _connection(user, "linkedin")
    tools = await _tools(user, conn["id"])
    assert set(tools) == {"get_profile", "create_post"}
    providers.on("POST", "https://api.linkedin.com/v2/ugcPosts",
                 lambda req: httpx.Response(201, headers={"x-restli-id": "urn:li:share:99"}))
    r = await _run(user, conn["id"], tools["create_post"]["id"], {"text": "Shipped Phase 3!"})
    assert r.status_code == 202
    r = await user.post(user.ws(f"/mcp/executions/{r.json()['id']}/approve"))
    assert r.json()["status"] == "succeeded"
    assert r.json()["result"]["structured_content"]["post_id"] == "urn:li:share:99"
    post = providers.find("POST", "https://api.linkedin.com/v2/ugcPosts")[-1]
    assert post.json()["author"] == "urn:li:person:li-abc"
    assert post.headers["x-restli-protocol-version"] == "2.0.0"


# ---- Telegram (pasted bot token) ----------------------------------------------------
async def test_telegram_connect_with_bot_token(make_user: Any, providers: FakeProviders) -> None:
    user = await make_user()
    r = await user.post(user.ws("/connections/telegram/token"), json={"token": "not-a-token"})
    assert r.status_code == 422 and r.json()["code"] == "invalid_token"
    r = await user.post(user.ws("/connections/telegram/token"), json={"token": "111111111:" + "z" * 35})
    assert r.status_code == 422 and r.json()["code"] == "invalid_token"  # well-formed, but Telegram rejects it
    r = await user.post(user.ws("/connections/telegram/authorize"))
    assert r.status_code == 409 and r.json()["code"] == "token_required"

    r = await user.post(user.ws("/connections/telegram/token"), json={"token": TELEGRAM_TOKEN})
    assert r.status_code == 201, r.text
    conn = r.json()
    assert conn["account_label"] == "@desk_bot_123456789" and TELEGRAM_TOKEN not in str(conn)
    tools = await _tools(user, conn["id"])
    r = await _run(user, conn["id"], tools["list_chats"]["id"], {})
    assert r.json()["result"]["structured_content"]["chats"][0]["id"] == 555
    r = await _run(user, conn["id"], tools["send_message"]["id"], {"chat_id": 555, "text": "Hi Sahil"})
    assert r.status_code == 202
    r = await user.post(user.ws(f"/mcp/executions/{r.json()['id']}/approve"))
    assert r.json()["status"] == "succeeded", r.text
    sent = [c for c in providers.find("POST", "https://api.telegram.org/") if c.url.endswith("/sendMessage")][-1]
    assert sent.json()["chat_id"] == 555 and sent.json()["text"] == "Hi Sahil"


# ---- privacy between members, plan limits, cleanup ------------------------------------
async def test_connections_are_private_to_their_owner(make_user: Any, providers: FakeProviders,
                                                      services: Any) -> None:
    prasad, sahil = await make_user(full_name="Prasad"), await make_user(full_name="Sahil")
    await _team_with_member(prasad, sahil, services, role="admin")
    await _connect(prasad, "github")
    conn = await _connection(prasad, "github")
    tools = await _tools(prasad, conn["id"])

    # Sahil (an admin!) sees that Prasad connected GitHub, but can't use it or see its results.
    seen = await _connection(sahil, "github")
    assert seen["is_mine"] is False and seen["owner"]["full_name"] == "Prasad"
    r = await _run(sahil, conn["id"], tools["list_repositories"]["id"], {})
    assert r.status_code == 403 and r.json()["code"] == "connection_not_owned"
    r = await sahil.patch(sahil.ws(f"/connections/{conn['id']}/tools/{tools['create_issue']['id']}"),
                          json={"policy": "allow"})
    assert r.status_code == 403

    providers.on("GET", "https://api.github.com/user/repos", [{"full_name": "prasad/secret-repo"}])
    run = (await _run(prasad, conn["id"], tools["list_repositories"]["id"], {})).json()
    pending = (await _run(prasad, conn["id"], tools["create_issue"]["id"], {"repo": "a/b", "title": "t"})).json()
    assert (await sahil.get(sahil.ws("/mcp/executions"))).json()["items"] == []
    assert (await sahil.get(sahil.ws(f"/mcp/executions/{run['id']}"))).status_code == 404
    assert (await sahil.post(sahil.ws(f"/mcp/executions/{pending['id']}/approve"))).status_code == 404
    overview = (await sahil.get(sahil.ws("/overview"))).json()
    assert overview["recent_executions"] == [] and overview["executions"]["pending_approvals"] == 0
    assert overview["apps"] == {"connected": 1, "mine": 0, "mine_expired": 0}
    assert len((await prasad.get(prasad.ws("/mcp/executions"))).json()["items"]) == 2

    # Admins may remove anyone's connection (e.g. offboarding); a member may not.
    r = await sahil.delete(sahil.ws(f"/connections/{conn['id']}"))
    assert r.status_code == 204
    assert providers.find("DELETE", "https://api.github.com/applications/github-cid/token")  # revoked at GitHub


async def test_member_cannot_remove_others_and_leaving_drops_their_apps(make_user: Any, providers: FakeProviders,
                                                                        services: Any) -> None:
    owner, member = await make_user(), await make_user()
    await _team_with_member(owner, member, services, role="member")
    await _connect(member, "github")
    conn = await _connection(member, "github")
    await _connect(owner, "gmail")
    gmail = await _connection(owner, "gmail")
    assert (await member.delete(member.ws(f"/connections/{gmail['id']}"))).status_code == 403

    async with services.db.system_session() as s:
        before = int((await s.execute(select(func.count()).select_from(Secret))).scalar_one())
    r = await member.delete(member.ws(f"/members/{member.id}"))
    assert r.status_code == 204
    remaining = (await owner.get(owner.ws("/connections"))).json()
    assert [c["id"] for c in remaining] == [gmail["id"]] and conn["id"] not in str(remaining)
    async with services.db.system_session() as s:
        after = int((await s.execute(select(func.count()).select_from(Secret))).scalar_one())
    assert after == before - 1  # the member's encrypted token is gone too


async def test_plan_limit_on_connected_apps(make_user: Any, providers: FakeProviders) -> None:
    user = await make_user()  # Free plan: 3 connected apps
    await _connect(user, "github")
    await _connect(user, "linkedin")
    assert (await user.post(user.ws("/connections/telegram/token"), json={"token": TELEGRAM_TOKEN})).status_code == 201
    r = await user.post(user.ws("/connections/telegram/token"), json={"token": TELEGRAM_TOKEN_2})
    assert r.status_code == 402 and r.json()["code"] == "plan_limit"
    assert (await _connect(user, "gmail"))["connect_error"] == ["plan_limit"]
    # Disconnecting frees a slot.
    tg = await _connection(user, "telegram")
    assert (await user.delete(user.ws(f"/connections/{tg['id']}"))).status_code == 204
    assert (await _connect(user, "gmail")) == {"connected": ["gmail"]}


async def test_viewer_cannot_connect(make_user: Any, providers: FakeProviders, services: Any) -> None:
    owner, viewer = await make_user(), await make_user()
    await _team_with_member(owner, viewer, services, role="viewer")
    r = await viewer.post(viewer.ws("/connections/github/authorize"))
    assert r.status_code == 403
    r = await viewer.post(viewer.ws("/connections/telegram/token"), json={"token": TELEGRAM_TOKEN})
    assert r.status_code == 403
