"""Authentication flows: registration, verification, login, refresh rotation/reuse, CSRF, password reset."""

from __future__ import annotations

from typing import Any

from omnidesk.core.email import CapturingEmailSender
from tests.conftest import PASSWORD, token_from


async def test_health_and_meta(new_client: Any) -> None:
    c = new_client()
    assert (await c.get("/healthz")).json() == {"status": "ok"}
    ready = (await c.get("/readyz")).json()
    assert ready["checks"]["database"] == "ok"
    meta = (await c.get("/api/v1/meta")).json()
    assert meta["features"]["email_verification_required"] is True
    assert meta["features"]["oauth_providers"] == []  # none configured in tests: buttons must not appear
    assert {m["key"]: m["status"] for m in meta["modules"]}["mcp_servers"] == "available"
    plans = (await c.get("/api/v1/plans")).json()
    assert [p["key"] for p in plans] == ["free", "professional", "business", "enterprise"]


async def test_security_headers(new_client: Any) -> None:
    r = await new_client().get("/api/v1/meta")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    assert "default-src 'none'" in r.headers["content-security-policy"]


async def test_register_verify_login_flow(new_client: Any, services: Any) -> None:
    c = new_client()
    r = await c.post("/api/v1/auth/register", json={"email": "Ada@Example.com", "password": PASSWORD,
                                                     "full_name": "Ada Lovelace"})
    assert r.status_code == 201 and r.json() == {"status": "verification_required", "user": None}
    assert "od_at" not in c.cookies  # no session before verification

    r = await c.post("/api/v1/auth/login", json={"email": "ada@example.com", "password": PASSWORD})
    assert r.status_code == 403 and r.json()["code"] == "email_not_verified"

    outbox: CapturingEmailSender = services.email
    mail = outbox.outbox[-1]
    assert mail.to == "ada@example.com" and "verify-email?token=" in mail.text
    r = await c.post("/api/v1/auth/verify-email", json={"token": token_from(mail.text, "/verify-email")})
    assert r.status_code == 200
    user = r.json()["user"]
    assert user["email_verified"] is True and user["has_password"] is True
    assert {"od_at", "od_rt", "od_csrf"} <= set(c.cookies.keys())

    # token is single use
    r = await c.post("/api/v1/auth/verify-email", json={"token": token_from(mail.text, "/verify-email")})
    assert r.status_code == 400 and r.json()["code"] == "invalid_token"

    me = (await c.get("/api/v1/me")).json()
    assert me["email"] == "ada@example.com"
    workspaces = (await c.get("/api/v1/workspaces")).json()
    assert len(workspaces) == 1 and workspaces[0]["type"] == "personal" and workspaces[0]["role"] == "owner"
    assert workspaces[0]["name"] == "Ada's Workspace" and workspaces[0]["plan"]["key"] == "free"

    fresh = new_client()
    r = await fresh.post("/api/v1/auth/login", json={"email": "ADA@example.com", "password": PASSWORD})
    assert r.status_code == 200 and r.json()["user"]["id"] == user["id"]


async def test_registration_validation(new_client: Any, make_user: Any) -> None:
    c = new_client()
    r = await c.post("/api/v1/auth/register", json={"email": "weak@example.com", "password": "short",
                                                     "full_name": "W"})
    assert r.status_code == 422 and r.json()["code"] == "weak_password"
    # 8 characters with * and + is accepted end to end.
    r = await c.post("/api/v1/auth/register", json={"email": "eight@example.com", "password": "Ab1*+xyz",
                                                     "full_name": "E"})
    assert r.status_code == 201, r.text
    r = await c.post("/api/v1/auth/register", json={"email": "not-an-email", "password": PASSWORD,
                                                     "full_name": "W"})
    assert r.status_code == 422 and r.json()["code"] == "validation_error"
    await make_user("dupe@example.com")
    r = await c.post("/api/v1/auth/register", json={"email": "DUPE@example.com", "password": PASSWORD,
                                                     "full_name": "W"})
    assert r.status_code == 409 and r.json()["code"] == "email_taken"


async def test_invalid_login_does_not_reveal_accounts(new_client: Any, make_user: Any) -> None:
    await make_user("real@example.com")
    c = new_client()
    wrong_pw = await c.post("/api/v1/auth/login", json={"email": "real@example.com", "password": "Wrong-pass-123"})
    no_user = await c.post("/api/v1/auth/login", json={"email": "ghost@example.com", "password": "Wrong-pass-123"})
    assert wrong_pw.status_code == no_user.status_code == 401
    assert wrong_pw.json()["code"] == no_user.json()["code"] == "invalid_credentials"
    assert (await c.post("/api/v1/auth/forgot-password", json={"email": "ghost@example.com"})).status_code == 202


async def test_csrf_required_for_cookie_authenticated_mutations(make_user: Any) -> None:
    user = await make_user()
    r = await user.client.patch("/api/v1/me", json={"full_name": "No CSRF"})
    assert r.status_code == 403 and r.json()["code"] == "csrf_failed"
    r = await user.client.patch("/api/v1/me", json={"full_name": "Bad"}, headers={"X-CSRF-Token": "forged"})
    assert r.status_code == 403
    r = await user.patch("/api/v1/me", json={"full_name": "With CSRF", "timezone": "Europe/Paris"})
    assert r.status_code == 200 and r.json()["full_name"] == "With CSRF" and r.json()["timezone"] == "Europe/Paris"


async def test_bearer_token_auth_skips_csrf(make_user: Any, new_client: Any) -> None:
    user = await make_user()
    bearer = new_client()
    token = user.client.cookies.get("od_at")
    r = await bearer.patch("/api/v1/me", json={"full_name": "API Client"}, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    r = await bearer.get("/api/v1/me", headers={"Authorization": "Bearer not-a-jwt"})
    assert r.status_code == 401 and r.json()["code"] == "not_authenticated"


async def test_refresh_rotation_and_reuse_detection(make_user: Any, new_client: Any) -> None:
    user = await make_user()
    old_refresh = user.client.cookies.get("od_rt", path="/api/v1/auth")
    r = await user.post("/api/v1/auth/refresh")
    assert r.status_code == 200
    new_refresh = user.client.cookies.get("od_rt", path="/api/v1/auth")
    assert new_refresh and new_refresh != old_refresh

    attacker = new_client()
    attacker.cookies.set("od_rt", old_refresh, path="/api/v1/auth")
    r = await attacker.post("/api/v1/auth/refresh")
    assert r.status_code == 401
    # Replay revoked the whole session: the legitimate holder is logged out too.
    assert (await user.get("/api/v1/me")).status_code == 401
    assert (await user.post("/api/v1/auth/refresh")).status_code == 401


async def test_logout_revokes_session(make_user: Any) -> None:
    user = await make_user()
    access = user.client.cookies.get("od_at")
    assert (await user.post("/api/v1/auth/logout")).status_code == 204
    r = await user.client.get("/api/v1/me", headers={"Authorization": f"Bearer {access}"})
    assert r.status_code == 401


async def test_password_reset_revokes_all_sessions(make_user: Any, new_client: Any, services: Any) -> None:
    user = await make_user("reset@example.com")
    other_device = new_client()
    await other_device.post("/api/v1/auth/login", json={"email": "reset@example.com", "password": PASSWORD})
    anon = new_client()
    assert (await anon.post("/api/v1/auth/forgot-password", json={"email": "reset@example.com"})).status_code == 202
    token = token_from(services.email.outbox[-1].text, "/reset-password")
    r = await anon.post("/api/v1/auth/reset-password", json={"token": token, "password": "weak"})
    assert r.status_code == 422
    # A failed attempt does not consume the token.
    r = await anon.post("/api/v1/auth/reset-password", json={"token": token, "password": "New-Password-99"})
    assert r.status_code == 204
    assert (await user.get("/api/v1/me")).status_code == 401
    assert (await other_device.get("/api/v1/me")).status_code == 401
    r = await anon.post("/api/v1/auth/login", json={"email": "reset@example.com", "password": "New-Password-99"})
    assert r.status_code == 200


async def test_change_password_and_sessions(make_user: Any, new_client: Any) -> None:
    user = await make_user("sess@example.com")
    second = new_client()
    await second.post("/api/v1/auth/login", json={"email": "sess@example.com", "password": PASSWORD})
    sessions = (await user.get("/api/v1/me/sessions")).json()
    assert len(sessions) == 2 and sum(s["current"] for s in sessions) == 1
    r = await user.post("/api/v1/me/change-password", json={"current_password": "nope", "new_password": "X-new-pass-1"})
    assert r.status_code == 403
    r = await user.post("/api/v1/me/change-password", json={"current_password": PASSWORD,
                                                             "new_password": "Another-Pass-77"})
    assert r.status_code == 204
    assert (await second.get("/api/v1/me")).status_code == 401   # other sessions revoked
    assert (await user.get("/api/v1/me")).status_code == 200     # current kept


async def test_unauthenticated_requests_rejected(new_client: Any) -> None:
    c = new_client()
    for path in ("/api/v1/me", "/api/v1/workspaces", "/api/v1/integrations/catalog"):
        r = await c.get(path)
        assert r.status_code == 401 and r.json()["code"] == "not_authenticated"


async def test_oauth_provider_not_configured(new_client: Any) -> None:
    r = await new_client().get("/api/v1/auth/oauth/github/authorize", follow_redirects=False)
    assert r.status_code == 404 and r.json()["code"] == "provider_not_configured"


async def test_account_export_and_deletion(make_user: Any, new_client: Any) -> None:
    user = await make_user("leaver@example.com")
    export = await user.get("/api/v1/me/export")
    assert export.status_code == 200 and "attachment" in export.headers["content-disposition"]
    body = export.json()
    assert body["user"]["email"] == "leaver@example.com" and len(body["workspaces"]) == 1
    r = await user.delete("/api/v1/me", json={"confirm": "DELETE", "password": "wrong-password"})
    assert r.status_code == 403
    r = await user.delete("/api/v1/me", json={"confirm": "DELETE", "password": PASSWORD})
    assert r.status_code == 204
    r = await new_client().post("/api/v1/auth/login", json={"email": "leaver@example.com", "password": PASSWORD})
    assert r.status_code == 401
