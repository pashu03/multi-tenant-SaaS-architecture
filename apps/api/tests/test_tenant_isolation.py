"""Tenant isolation at two independent layers:

1. API: a user can never read or mutate another workspace's resources (404, never 403, so existence
   does not leak).
2. Database: even if application code forgot a filter, PostgreSQL row-level security stops the
   runtime role from seeing or writing another tenant's rows.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from omnidesk.core.db import set_rls_context
from omnidesk.models import AuditLog, McpServer, Secret, Workspace, WorkspaceMember


async def _server(user: Any, url: str = "http://127.0.0.1:9/mcp") -> dict[str, Any]:
    r = await user.post(user.ws("/mcp/servers"), json={
        "name": "Private Server", "url": url, "auth": {"type": "bearer", "token": "tenant-a-secret-token"}})
    assert r.status_code == 201, r.text
    return r.json()


async def test_api_blocks_cross_tenant_access(make_user: Any) -> None:
    alice = await make_user("alice@example.com")
    mallory = await make_user("mallory@example.com")
    server = await _server(alice)
    a = alice.workspace_id
    attempts = [
        ("GET", f"/api/v1/workspaces/{a}"),
        ("GET", f"/api/v1/workspaces/{a}/overview"),
        ("GET", f"/api/v1/workspaces/{a}/members"),
        ("GET", f"/api/v1/workspaces/{a}/audit-logs"),
        ("GET", f"/api/v1/workspaces/{a}/mcp/servers"),
        ("GET", f"/api/v1/workspaces/{a}/mcp/servers/{server['id']}"),
        ("GET", f"/api/v1/workspaces/{a}/mcp/tools"),
        ("GET", f"/api/v1/workspaces/{a}/mcp/executions"),
        ("PATCH", f"/api/v1/workspaces/{a}"),
        ("PATCH", f"/api/v1/workspaces/{a}/mcp/servers/{server['id']}"),
        ("DELETE", f"/api/v1/workspaces/{a}/mcp/servers/{server['id']}"),
        ("POST", f"/api/v1/workspaces/{a}/mcp/servers/{server['id']}/test"),
        ("POST", f"/api/v1/workspaces/{a}/invitations"),
    ]
    for method, url in attempts:
        if method == "GET":
            r = await mallory.get(url)
        elif method == "PATCH":
            r = await mallory.patch(url, json={"name": "pwned"})
        elif method == "DELETE":
            r = await mallory.delete(url)
        else:
            r = await mallory.post(url, json={"email": "x@example.com"})
        assert r.status_code == 404, (method, url, r.status_code, r.text)
        assert r.json()["code"] == "workspace_not_found"

    # Mallory using her own workspace in the path but Alice's server id: still not found.
    r = await mallory.get(mallory.ws(f"/mcp/servers/{server['id']}"))
    assert r.status_code == 404 and r.json()["code"] == "server_not_found"
    r = await mallory.patch(mallory.ws(f"/mcp/servers/{server['id']}"), json={"name": "x"})
    assert r.status_code == 404
    assert (await alice.get(alice.ws(f"/mcp/servers/{server['id']}"))).json()["name"] == "Private Server"


async def test_credentials_never_returned(make_user: Any) -> None:
    alice = await make_user()
    server = await _server(alice)
    blob = str(server) + str((await alice.get(alice.ws("/mcp/servers"))).json())
    assert "tenant-a-secret-token" not in blob
    assert server["has_credential"] is True and server["credential_hint"] == "••••oken"


async def test_rls_blocks_reads_and_writes_without_matching_context(make_user: Any, services: Any) -> None:
    alice = await make_user("alice2@example.com")
    bob = await make_user("bob2@example.com")
    await _server(alice)
    a_ws, b_ws = uuid.UUID(alice.workspace_id), uuid.UUID(bob.workspace_id)
    a_user, b_user = uuid.UUID(alice.id), uuid.UUID(bob.id)

    # Sanity: the system (owner) role sees Alice's server and encrypted secret.
    async with services.db.system_session() as system:
        assert (await system.execute(select(McpServer).where(McpServer.workspace_id == a_ws))).first() is not None
        secret = (await system.execute(select(Secret).where(Secret.workspace_id == a_ws))).scalar_one()
        assert b"tenant-a-secret-token" not in secret.ciphertext

    # Runtime role, no tenant context at all: nothing is visible.
    async with services.db.session() as s:
        role = (await s.execute(text("SELECT current_user"))).scalar_one()
        assert role == services.settings.db_app_role
        assert (await s.execute(select(McpServer))).all() == []
        assert (await s.execute(select(Secret))).all() == []
        assert (await s.execute(select(Workspace))).all() == []

    # Runtime role in Bob's context: Alice's rows are invisible even with an explicit filter.
    async with services.db.session(user_id=b_user, workspace_id=b_ws) as s:
        assert (await s.execute(select(McpServer).where(McpServer.workspace_id == a_ws))).all() == []
        assert (await s.execute(select(Secret).where(Secret.workspace_id == a_ws))).all() == []
        assert (await s.execute(select(AuditLog).where(AuditLog.workspace_id == a_ws))).all() == []
        visible_ws = {w.id for w in (await s.execute(select(Workspace))).scalars()}
        assert visible_ws == {b_ws}
        members = (await s.execute(select(WorkspaceMember))).scalars().all()
        assert {m.user_id for m in members} == {b_user}
        # UPDATE/DELETE silently affect zero rows under RLS
        res = await s.execute(text("UPDATE mcp_servers SET name = 'pwned' WHERE workspace_id = :w"), {"w": a_ws})
        assert res.rowcount == 0
        res = await s.execute(text("DELETE FROM mcp_servers WHERE workspace_id = :w"), {"w": a_ws})
        assert res.rowcount == 0

    # Writing a row into another tenant is rejected by the WITH CHECK clause.
    with pytest.raises(DBAPIError, match="row-level security"):
        async with services.db.session(user_id=b_user, workspace_id=b_ws) as s:
            s.add(McpServer(workspace_id=a_ws, name="planted", slug="planted", url="https://x.example.com",
                            transport="streamable_http", auth_type="none", timeout_seconds=30, enabled=True,
                            enabled_capabilities={}, status="unknown", consecutive_failures=0,
                            custom_header_names=[], discovered_resources=[], discovered_prompts=[]))
            await s.flush()

    # Changing context mid-session switches visibility deterministically.
    async with services.db.session(user_id=a_user, workspace_id=a_ws) as s:
        assert len((await s.execute(select(McpServer))).all()) == 1
        await set_rls_context(s, user_id=b_user, workspace_id=b_ws)
        assert (await s.execute(select(McpServer))).all() == []
        await s.commit()  # context survives commits (re-applied on every new transaction)
        assert (await s.execute(select(McpServer))).all() == []


async def test_audit_log_is_append_only_for_runtime_role(make_user: Any, services: Any) -> None:
    alice = await make_user()
    ws, uid = uuid.UUID(alice.workspace_id), uuid.UUID(alice.id)
    with pytest.raises(DBAPIError, match="permission denied"):
        async with services.db.session(user_id=uid, workspace_id=ws) as s:
            await s.execute(text("DELETE FROM audit_logs"))
    with pytest.raises(DBAPIError, match="permission denied"):
        async with services.db.session(user_id=uid, workspace_id=ws) as s:
            await s.execute(text("UPDATE audit_logs SET action = 'tampered'"))


async def test_runtime_role_cannot_modify_plans(services: Any) -> None:
    with pytest.raises(DBAPIError, match="permission denied"):
        async with services.db.session() as s:
            await s.execute(text("UPDATE plans SET price_monthly_cents = 0"))
