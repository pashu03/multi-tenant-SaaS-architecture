"""Super Admin panel, owner-approved support access, account suspension and workspace analytics."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from sqlalchemy import update

from omnidesk.core.security import utcnow
from omnidesk.models import SupportAccessGrant, User


async def _make_admin(services: Any, user: Any) -> None:
    async with services.db.system_session() as session:
        await session.execute(update(User).where(User.email == user.email).values(is_platform_admin=True))


async def _run_tools(user: Any, tools_server: Any) -> None:
    server = (await user.post(user.ws("/mcp/servers"), json={"name": "Tools", "url": tools_server.url})).json()
    tools = {t["name"]: t for t in (await user.post(user.ws(f"/mcp/servers/{server['id']}/discover"))).json()["tools"]}
    for name, args in (("echo", {"text": "hi"}), ("echo", {"text": "again"}), ("fails", {})):
        await user.patch(user.ws(f"/mcp/tools/{tools[name]['id']}"), json={"enabled": True})
        await user.post(user.ws(f"/mcp/tools/{tools[name]['id']}/execute"), json={"arguments": args})


async def test_admin_requires_platform_admin(make_user: Any) -> None:
    user = await make_user()
    for path in ("/api/v1/admin/overview", "/api/v1/admin/workspaces", "/api/v1/admin/users", "/api/v1/admin/audit"):
        r = await user.get(path)
        assert r.status_code == 403 and r.json()["code"] == "forbidden", path


async def test_overview_workspaces_users_and_plan_assignment(make_user: Any, services: Any,
                                                            tools_server: Any) -> None:
    admin, owner = await make_user("admin@example.com"), await make_user("owner@corp.example")
    await _make_admin(services, admin)
    await _run_tools(owner, tools_server)

    overview = (await admin.get("/api/v1/admin/overview")).json()
    assert overview["users"]["total"] == 2 and overview["users"]["admins"] == 1 and overview["users"]["new_7d"] == 2
    assert overview["workspaces"] == {"total": 2, "personal": 2, "team": 0}
    assert {p["key"]: p["workspaces"] for p in overview["plans"]}["free"] == 2 and overview["mrr_cents"] == 0
    assert len(overview["signups_30d"]) == 30 and overview["signups_30d"][-1]["count"] == 2
    assert overview["health_24h"]["tool_executions"] == 3 and overview["health_24h"]["tool_failures"] == 1
    assert overview["system"]["email_mode"] == "mock" and overview["system"]["stripe_enabled"] is False

    found = (await admin.get("/api/v1/admin/workspaces", params={"q": "corp.example"})).json()["items"]
    assert [w["id"] for w in found] == [owner.workspace_id]
    assert found[0]["owner"]["email"] == "owner@corp.example" and found[0]["plan_key"] == "free"
    detail = (await admin.get(f"/api/v1/admin/workspaces/{owner.workspace_id}")).json()
    assert detail["counts"]["mcp_servers"] == 1 and detail["counts"]["tool_executions_30d"] == 3
    assert detail["support_grants"] == []

    r = await admin.post(f"/api/v1/admin/workspaces/{owner.workspace_id}/plan",
                         json={"plan_key": "enterprise", "reason": "Signed enterprise contract #42"})
    assert r.status_code == 200 and r.json()["plan_key"] == "enterprise"
    billing = (await owner.get(owner.ws("/billing"))).json()
    assert billing["plan"]["key"] == "enterprise" and billing["subscription"]["managed_by"] == "internal"
    assert (await owner.get(owner.ws("/notifications"))).json()["items"][0]["kind"] == "billing"
    logs = (await owner.get(owner.ws("/audit-logs"))).json()["items"]
    assigned = next(entry for entry in logs if entry["action"] == "billing.plan_assigned")
    assert assigned["actor"]["email"] == "admin@example.com" and assigned["metadata"]["reason"].startswith("Signed")

    users = (await admin.get("/api/v1/admin/users", params={"q": "corp"})).json()["items"]
    assert [u["email"] for u in users] == ["owner@corp.example"] and users[0]["workspaces"] == 1
    assert (await admin.get("/api/v1/admin/users", params={"status": "admin"})).json()["items"][0]["email"] == \
        "admin@example.com"


async def test_suspension_revokes_sessions(make_user: Any, services: Any, new_client: Any) -> None:
    from tests.conftest import PASSWORD

    admin, user = await make_user("admin@example.com"), await make_user("someone@example.com")
    await _make_admin(services, admin)
    r = await admin.post(f"/api/v1/admin/users/{admin.id}/suspend", json={"reason": "testing"})
    assert r.status_code == 409 and r.json()["code"] == "self_action"
    r = await admin.post(f"/api/v1/admin/users/{user.id}/suspend", json={"reason": "Abuse report #7"})
    assert r.status_code == 200 and r.json()["is_active"] is False
    assert (await user.get("/api/v1/me")).status_code == 401
    fresh = new_client()
    login = await fresh.post("/api/v1/auth/login", json={"email": user.email, "password": PASSWORD})
    assert login.status_code in (401, 403)
    assert (await admin.post(f"/api/v1/admin/users/{user.id}/reactivate",
                             json={"reason": "Resolved"})).json()["is_active"] is True
    assert (await fresh.post("/api/v1/auth/login", json={"email": user.email, "password": PASSWORD})).status_code == 200
    audit = (await admin.get("/api/v1/admin/audit")).json()["items"]
    assert [a["action"] for a in audit][:2] == ["admin.user_reactivated", "admin.user_suspended"]


async def test_support_access_lifecycle(make_user: Any, services: Any, tools_server: Any) -> None:
    from tests.test_workspaces import _invite_and_join, _team

    admin = await make_user("admin@example.com")
    owner, coadmin = await make_user("owner@example.com"), await make_user("coadmin@example.com")
    await _make_admin(services, admin)
    owner.workspace_id = await _team(owner)
    await _invite_and_join(owner, coadmin, owner.workspace_id, "admin", services)
    coadmin.workspace_id = owner.workspace_id
    await _run_tools(owner, tools_server)
    base = f"/api/v1/admin/workspaces/{owner.workspace_id}"

    r = await admin.get(f"{base}/diagnostics")
    assert r.status_code == 403 and r.json()["code"] == "support_access_required"
    grant = (await admin.post(f"{base}/support-access", json={
        "reason": "Customer reported failing tool calls (ticket 1234)", "hours": 2})).json()
    assert grant["status"] == "requested" and grant["active"] is False
    again = await admin.post(f"{base}/support-access", json={"reason": "Duplicate request for access", "hours": 2})
    assert again.status_code == 409 and again.json()["code"] == "grant_exists"
    inbox = (await owner.get(owner.ws("/notifications"))).json()["items"]
    assert inbox[0]["kind"] == "support_access" and "ticket 1234" in inbox[0]["body"]
    await services.notifier.drain()
    assert any(m.to == "owner@example.com" for m in services.email.outbox)

    listed = (await coadmin.get(coadmin.ws("/support-access"))).json()
    assert [g["id"] for g in listed] == [grant["id"]]
    r = await coadmin.post(coadmin.ws(f"/support-access/{grant['id']}/approve"))
    assert r.status_code == 403 and r.json()["code"] == "owner_only"
    approved = (await owner.post(owner.ws(f"/support-access/{grant['id']}/approve"))).json()
    assert approved["status"] == "approved" and approved["active"] and approved["decided_by"]["email"] == \
        "owner@example.com"

    diag = (await admin.get(f"{base}/diagnostics")).json()
    assert diag["mcp_servers"][0]["name"] == "Tools"
    assert [e["tool"] for e in diag["failed_executions"]] == ["fails"]
    assert "arguments" not in diag["failed_executions"][0] and "result" not in diag["failed_executions"][0]
    actions = [a["action"] for a in (await owner.get(owner.ws("/audit-logs"))).json()["items"]]
    assert {"support.requested", "support.approved", "support.viewed"} <= set(actions)
    mine = (await admin.get("/api/v1/admin/support-access")).json()
    assert mine[0]["workspace_name"] == "Acme Team" and mine[0]["active"] is True

    revoked = (await owner.post(owner.ws(f"/support-access/{grant['id']}/revoke"))).json()
    assert revoked["status"] == "revoked"
    assert (await admin.get(f"{base}/diagnostics")).status_code == 403

    second = (await admin.post(f"{base}/support-access", json={
        "reason": "Follow-up on the failing tool calls", "hours": 1})).json()
    await owner.post(owner.ws(f"/support-access/{second['id']}/approve"))
    async with services.db.system_session() as session:
        await session.execute(update(SupportAccessGrant).where(SupportAccessGrant.id == second["id"]).values(
            expires_at=utcnow() - timedelta(minutes=1)))
    assert (await admin.get(f"{base}/diagnostics")).status_code == 403
    statuses = {g["id"]: g["status"] for g in (await owner.get(owner.ws("/support-access"))).json()}
    assert statuses == {grant["id"]: "revoked", second["id"]: "expired"}
    r = await owner.post(owner.ws(f"/support-access/{second['id']}/deny"))
    assert r.status_code == 409


async def test_workspace_analytics(make_user: Any, services: Any, tools_server: Any) -> None:
    from tests.test_workspaces import _invite_and_join, _team

    owner, member = await make_user("owner@example.com"), await make_user("member@example.com")
    owner.workspace_id = await _team(owner)
    await _invite_and_join(owner, member, owner.workspace_id, "member", services)
    member.workspace_id = owner.workspace_id
    await _run_tools(owner, tools_server)
    await owner.post(owner.ws("/tasks"), json={"title": "Done already"})
    task = (await owner.get(owner.ws("/tasks"))).json()[0]
    await owner.patch(owner.ws(f"/tasks/{task['id']}"), json={"status": "done"})

    assert (await member.get(member.ws("/analytics"))).status_code == 403
    assert (await owner.get(owner.ws("/analytics"), params={"days": 12})).status_code == 422
    data = (await owner.get(owner.ws("/analytics"), params={"days": 7})).json()
    assert data["days"] == 7 and len(data["daily"]) == 7 and data["timezone"] == "UTC"
    assert data["totals"]["tool_executions"] == 3 and data["totals"]["tool_failures"] == 1
    assert data["totals"]["tasks_completed"] == 1 and data["daily"][-1]["tool_executions"] == 3
    top = {t["tool"]: t for t in data["top_tools"]}
    assert top["echo"]["executions"] == 2 and top["fails"]["failures"] == 1 and top["echo"]["server"] == "Tools"
    assert data["executions_by_source"] == {"manual": 3}
