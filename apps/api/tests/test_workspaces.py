"""Workspaces, RBAC, invitations, membership rules and the audit log."""

from __future__ import annotations

from typing import Any

from tests.conftest import token_from


async def _team(owner: Any, name: str = "Acme Team") -> str:
    r = await owner.post("/api/v1/workspaces", json={"name": name})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["type"] == "team" and body["role"] == "owner" and "workspace.delete" in body["permissions"]
    return str(body["id"])


async def _invite_and_join(owner: Any, member: Any, workspace_id: str, role: str, services: Any) -> None:
    r = await owner.post(f"/api/v1/workspaces/{workspace_id}/invitations", json={"email": member.email, "role": role})
    assert r.status_code == 201, r.text
    token = token_from(services.email.outbox[-1].text, "/invite/")
    preview = (await member.get(f"/api/v1/invitations/{token}")).json()
    assert preview["email"] == member.email and preview["role"] == role
    r = await member.post(f"/api/v1/invitations/{token}/accept")
    assert r.status_code == 200, r.text
    assert r.json()["role"] == role


async def test_workspace_crud_and_detail(make_user: Any) -> None:
    owner = await make_user()
    ws = await _team(owner)
    detail = (await owner.get(f"/api/v1/workspaces/{ws}")).json()
    assert detail["plan"]["key"] == "free" and detail["limits"]["mcp_servers"] == 2
    assert detail["usage"] == {"mcp_servers": 0, "members": 1}

    r = await owner.patch(f"/api/v1/workspaces/{ws}", json={"name": "Renamed", "slug": "acme-renamed"})
    assert r.status_code == 200 and r.json()["slug"] == "acme-renamed"

    other = await make_user()
    other_ws = await _team(other, "Other")
    r = await other.patch(f"/api/v1/workspaces/{other_ws}", json={"slug": "acme-renamed"})
    assert r.status_code == 409 and r.json()["code"] == "slug_taken"

    r = await owner.delete(f"/api/v1/workspaces/{owner.workspace_id}", json={"confirm": "x"})
    assert r.status_code == 409 and r.json()["code"] == "personal_workspace"
    r = await owner.delete(f"/api/v1/workspaces/{ws}", json={"confirm": "wrong"})
    assert r.status_code == 422
    r = await owner.delete(f"/api/v1/workspaces/{ws}", json={"confirm": "acme-renamed"})
    assert r.status_code == 204
    assert (await owner.get(f"/api/v1/workspaces/{ws}")).status_code == 404


async def test_plan_limit_on_workspace_creation(make_user: Any) -> None:
    owner = await make_user()
    await _team(owner, "One")  # free plan: personal + 1 team workspace
    r = await owner.post("/api/v1/workspaces", json={"name": "Two"})
    assert r.status_code == 402 and r.json()["code"] == "plan_limit"


async def test_invitation_flow_and_roles(make_user: Any, services: Any) -> None:
    owner = await make_user("owner@example.com")
    admin = await make_user("admin@example.com")
    member = await make_user("member@example.com")
    ws = await _team(owner)
    await _invite_and_join(owner, admin, ws, "admin", services)
    await _invite_and_join(owner, member, ws, "member", services)

    members = (await owner.get(f"/api/v1/workspaces/{ws}/members")).json()
    assert {m["email"]: m["role"] for m in members} == {
        "owner@example.com": "owner", "admin@example.com": "admin", "member@example.com": "member"}

    member_view = (await member.get(f"/api/v1/workspaces/{ws}")).json()
    assert "mcp.execute" in member_view["permissions"] and "mcp.manage" not in member_view["permissions"]

    # member cannot invite or manage
    r = await member.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": "x@example.com", "role": "viewer"})
    assert r.status_code == 403
    r = await member.patch(f"/api/v1/workspaces/{ws}/members/{admin.id}", json={"role": "viewer"})
    assert r.status_code == 403
    # admin cannot touch the owner or grant ownership
    r = await admin.patch(f"/api/v1/workspaces/{ws}/members/{owner.id}", json={"role": "member"})
    assert r.status_code == 403
    r = await admin.patch(f"/api/v1/workspaces/{ws}/members/{member.id}", json={"role": "owner"})
    assert r.status_code == 403
    # admin can demote a member to viewer
    r = await admin.patch(f"/api/v1/workspaces/{ws}/members/{member.id}", json={"role": "viewer"})
    assert r.status_code == 200 and r.json()["role"] == "viewer"
    # last owner cannot leave or be demoted
    r = await owner.delete(f"/api/v1/workspaces/{ws}/members/{owner.id}")
    assert r.status_code == 409 and r.json()["code"] == "last_owner"
    # member can leave voluntarily
    assert (await member.delete(f"/api/v1/workspaces/{ws}/members/{member.id}")).status_code == 204
    assert (await member.get(f"/api/v1/workspaces/{ws}")).status_code == 404


async def test_invitation_email_must_match(make_user: Any, services: Any) -> None:
    owner = await make_user()
    intended = await make_user("intended@example.com")
    intruder = await make_user("intruder@example.com")
    ws = await _team(owner)
    await owner.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": intended.email, "role": "member"})
    token = token_from(services.email.outbox[-1].text, "/invite/")
    r = await intruder.post(f"/api/v1/invitations/{token}/accept")
    assert r.status_code == 403 and r.json()["code"] == "invitation_email_mismatch"
    assert (await intended.post(f"/api/v1/invitations/{token}/accept")).status_code == 200
    r = await intended.post(f"/api/v1/invitations/{token}/accept")  # single use
    assert r.status_code == 404
    r = await owner.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": intended.email, "role": "member"})
    assert r.status_code == 409 and r.json()["code"] == "already_member"


async def test_personal_workspace_cannot_invite(make_user: Any) -> None:
    owner = await make_user()
    r = await owner.post(owner.ws("/invitations"), json={"email": "a@example.com", "role": "member"})
    assert r.status_code == 409 and r.json()["code"] == "personal_workspace"


async def test_member_limit_enforced(make_user: Any, services: Any) -> None:
    owner = await make_user()
    ws = await _team(owner)
    for i in range(2):  # free plan: 3 members incl. owner
        r = await owner.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": f"m{i}@example.com"})
        assert r.status_code == 201
    r = await owner.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": "m9@example.com"})
    assert r.status_code == 402 and r.json()["code"] == "plan_limit"
    invitations = (await owner.get(f"/api/v1/workspaces/{ws}/invitations")).json()
    assert len(invitations) == 2
    assert (await owner.delete(f"/api/v1/workspaces/{ws}/invitations/{invitations[0]['id']}")).status_code == 204


async def test_audit_log_records_actions_and_is_paginated(make_user: Any, services: Any) -> None:
    owner = await make_user()
    viewer = await make_user("viewer@example.com")
    ws = await _team(owner)
    await _invite_and_join(owner, viewer, ws, "viewer", services)
    for i in range(3):
        await owner.patch(f"/api/v1/workspaces/{ws}", json={"name": f"Name {i}"})
    page1 = (await owner.get(f"/api/v1/workspaces/{ws}/audit-logs?limit=3")).json()
    assert len(page1["items"]) == 3 and page1["next_cursor"]
    page2 = (await owner.get(f"/api/v1/workspaces/{ws}/audit-logs?limit=50&cursor={page1['next_cursor']}")).json()
    actions = [i["action"] for i in page1["items"] + page2["items"]]
    assert actions.count("workspace.updated") == 3
    assert {"workspace.created", "member.invited", "member.joined"} <= set(actions)
    ids = [i["id"] for i in page1["items"] + page2["items"]]
    assert len(ids) == len(set(ids))
    assert (await viewer.get(f"/api/v1/workspaces/{ws}/audit-logs")).status_code == 403
    overview = (await viewer.get(f"/api/v1/workspaces/{ws}/overview")).json()
    assert overview["recent_activity"] == [] and overview["members"] == 2


async def test_catalog_is_honest(make_user: Any) -> None:
    user = await make_user()
    items = (await user.get("/api/v1/integrations/catalog")).json()
    available = {i["key"] for i in items if i["status"] == "available"}
    # Nothing is claimed as available unless implemented: the MCP gateway plus the native connectors.
    from omnidesk.integrations.base import REGISTRY
    assert available == {"custom_mcp", *REGISTRY}
    assert set(REGISTRY) == {"github", "gmail", "linkedin", "google_calendar", "google_drive", "google_sheets",
                             "telegram"}
    assert {i["key"] for i in items} >= {"gmail", "github", "google_calendar", "linkedin", "slack", "stripe"}
    dev = (await user.get("/api/v1/integrations/catalog?category=developer&q=git")).json()
    assert {i["key"] for i in dev} == {"github", "gitlab"}
