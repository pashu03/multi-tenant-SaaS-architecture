"""MCP Marketplace: admin listing management, live verification, browsing and one-click install."""

from __future__ import annotations

from typing import Any

from sqlalchemy import update

from omnidesk.models import User


async def _admin(make_user: Any, services: Any, email: str = "admin@example.com") -> Any:
    user = await make_user(email)
    async with services.db.system_session() as s:
        await s.execute(update(User).where(User.email == email).values(is_platform_admin=True))
    return user


def _listing(url: str, slug: str = "local-tools", **extra: Any) -> dict[str, Any]:
    return {"slug": slug, "name": extra.pop("name", "Local Tools"), "publisher": "OmniDesk Tests",
            "description": "Test server", "category": "developer", "tags": ["test"], "url": url, **extra}


async def test_admin_manages_and_verifies_listings(make_user: Any, services: Any, tools_server: Any,
                                                   auth_server: Any) -> None:
    admin = await _admin(make_user, services)
    member = await make_user("someone@example.com")
    assert (await member.get("/api/v1/admin/marketplace")).status_code == 403
    assert (await member.post("/api/v1/admin/marketplace", json=_listing(tools_server.url))).status_code == 403

    r = await admin.post("/api/v1/admin/marketplace", json=_listing(tools_server.url))
    assert r.status_code == 201, r.text
    listing = r.json()
    assert listing["source"] == "admin" and listing["verification"]["status"] == "unverified"
    dup = await admin.post("/api/v1/admin/marketplace", json=_listing(tools_server.url))
    assert dup.status_code == 409 and dup.json()["code"] == "slug_taken"

    verified = (await admin.post(f"/api/v1/admin/marketplace/{listing['id']}/verify")).json()
    v = verified["verification"]
    assert v["status"] == "verified" and v["checked_at"] and v["protocol_version"]
    assert v["server_info"]["name"] == "omnidesk-test-tools"
    assert {"echo", "add", "create_ticket"} <= {t["name"] for t in v["tools"]}

    secured = (await admin.post("/api/v1/admin/marketplace", json=_listing(
        auth_server.url, slug="secured", name="Secured", auth_type="bearer",
        auth_help="Paste the test token."))).json()
    checked = (await admin.post(f"/api/v1/admin/marketplace/{secured['id']}/verify")).json()
    assert checked["verification"]["status"] == "auth_required" and checked["verification"]["error"] is None

    dead = (await admin.post("/api/v1/admin/marketplace", json=_listing(
        "http://127.0.0.1:9/mcp", slug="dead", name="Dead"))).json()
    failed = (await admin.post(f"/api/v1/admin/marketplace/{dead['id']}/verify")).json()
    assert failed["verification"]["status"] == "failed" and failed["installable"] is False
    assert failed["verification"]["error"].startswith("connection_failed")

    # Saving the full form unchanged except the description keeps the verification.
    edited = (await admin.patch(f"/api/v1/admin/marketplace/{listing['id']}", json={
        **_listing(tools_server.url), "description": "Better words", "published": True})).json()
    assert edited["description"] == "Better words" and edited["verification"]["status"] == "verified"
    moved = (await admin.patch(f"/api/v1/admin/marketplace/{listing['id']}",
                               json={"url": auth_server.url})).json()
    assert moved["verification"]["status"] == "unverified" and moved["verification"]["tools"] == []
    hidden = (await admin.patch(f"/api/v1/admin/marketplace/{dead['id']}", json={"published": False})).json()
    assert hidden["published"] is False
    browse = (await member.get(member.ws("/marketplace"))).json()
    assert "dead" not in {li["slug"] for li in browse}
    assert (await admin.delete(f"/api/v1/admin/marketplace/{dead['id']}")).status_code == 204
    all_slugs = {li["slug"] for li in (await admin.get("/api/v1/admin/marketplace")).json()}
    assert "dead" not in all_slugs and "secured" in all_slugs


async def test_install_no_auth_listing(make_user: Any, services: Any, tools_server: Any) -> None:
    admin = await _admin(make_user, services)
    listing = (await admin.post("/api/v1/admin/marketplace", json=_listing(tools_server.url))).json()
    await admin.post(f"/api/v1/admin/marketplace/{listing['id']}/verify")
    user = await make_user()

    browse = (await user.get(user.ws("/marketplace?category=developer&q=local"))).json()
    assert [li["slug"] for li in browse] == ["local-tools"] and browse[0]["installed_server_id"] is None
    r = await user.post(user.ws("/marketplace/local-tools/install"), json={})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["server"]["url"] == tools_server.url and body["server"]["status"] == "healthy"
    assert body["discovery_error"] is None and body["discovery"]["added"] >= 3
    assert all(t["enabled"] is False for t in body["discovery"]["tools"])  # the user still chooses what to enable
    installed = (await user.get(user.ws("/marketplace?q=local"))).json()[0]
    assert installed["installed_server_id"] == body["server"]["id"]
    again = await user.post(user.ws("/marketplace/local-tools/install"), json={})
    assert again.status_code == 409 and again.json()["code"] == "already_installed"
    assert again.json()["errors"][0]["server_id"] == body["server"]["id"]
    logs = (await user.get(user.ws("/audit-logs?action=marketplace"))).json()["items"]
    assert logs and logs[0]["metadata"]["listing"] == "local-tools"


async def test_install_token_listing_and_restrictions(make_user: Any, services: Any, auth_server: Any,
                                                      tools_server: Any) -> None:
    admin = await _admin(make_user, services)
    await admin.post("/api/v1/admin/marketplace", json=_listing(
        auth_server.url, slug="secured", name="Secured", auth_type="bearer"))
    user = await make_user()
    r = await user.post(user.ws("/marketplace/secured/install"), json={})
    assert r.status_code == 422 and r.json()["code"] == "credential_required"

    # The auth test server also requires an X-Team header, so discovery fails; the server is still added.
    r = await user.post(user.ws("/marketplace/secured/install"), json={"credential": "s3cret-token-value"})
    assert r.status_code == 201
    assert r.json()["discovery"] is None and r.json()["discovery_error"]["code"] == "auth_failed"
    server = r.json()["server"]
    assert server["has_credential"] is True and server["auth_type"] == "bearer" and "s3cret" not in r.text

    await admin.post("/api/v1/admin/marketplace", json=_listing(
        "http://127.0.0.1:9/oauth-app", slug="oauth-app", name="OAuth App", auth_type="oauth"))
    r = await user.post(user.ws("/marketplace/oauth-app/install"), json={})
    assert r.status_code == 409 and r.json()["code"] == "not_installable"
    assert (await user.post(user.ws("/marketplace/nope/install"), json={})).status_code == 404

    # Free plan allows 2 MCP servers: installing a third is refused.
    await admin.post("/api/v1/admin/marketplace", json=_listing(tools_server.url))
    await admin.post("/api/v1/admin/marketplace", json=_listing(
        tools_server.url + "?v=2", slug="local-tools-2", name="Local Tools Two"))
    assert (await user.post(user.ws("/marketplace/local-tools/install"), json={})).status_code == 201
    r = await user.post(user.ws("/marketplace/local-tools-2/install"), json={})
    assert r.status_code == 402 and r.json()["code"] == "plan_limit"


async def test_viewers_browse_but_cannot_install(make_user: Any, services: Any) -> None:
    from tests.test_workspaces import _invite_and_join, _team

    admin = await _admin(make_user, services)
    for slug, auth in (("open-docs", "none"), ("oauth-app", "oauth")):
        await admin.post("/api/v1/admin/marketplace", json=_listing(
            f"http://127.0.0.1:9/{slug}", slug=slug, name=slug.title(), auth_type=auth))
    owner = await make_user("owner@example.com")
    viewer = await make_user("viewer@example.com")
    ws = await _team(owner)
    await _invite_and_join(owner, viewer, ws, "viewer", services)
    viewer.workspace_id = ws
    listings = (await viewer.get(viewer.ws("/marketplace"))).json()
    assert {"open-docs", "oauth-app"} <= {li["slug"] for li in listings}
    oauth = next(li for li in listings if li["slug"] == "oauth-app")
    assert oauth["installable"] is False and oauth["auth_type"] == "oauth"
    assert listings[-1]["slug"] == "oauth-app"  # OAuth-only listings sort last
    assert (await viewer.post(viewer.ws("/marketplace/open-docs/install"), json={})).status_code == 403
