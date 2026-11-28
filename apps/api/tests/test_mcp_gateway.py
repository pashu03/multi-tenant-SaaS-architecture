"""MCP Gateway end-to-end against real MCP servers built with the official SDK."""

from __future__ import annotations

from typing import Any

from omnidesk.core.net import EgressPolicy
from tests import mcp_servers
from tests.mcp_servers import INJECTION_TEXT


async def _register(user: Any, url: str, **extra: Any) -> dict[str, Any]:
    body = {"name": extra.pop("name", "Test Tools"), "url": url, **extra}
    r = await user.post(user.ws("/mcp/servers"), json=body)
    assert r.status_code == 201, r.text
    return r.json()


async def _discover(user: Any, server_id: str) -> dict[str, Any]:
    r = await user.post(user.ws(f"/mcp/servers/{server_id}/discover"))
    assert r.status_code == 200, r.text
    return r.json()


def _tool(discovery: dict[str, Any], name: str) -> dict[str, Any]:
    return next(t for t in discovery["tools"] if t["name"] == name)


async def _enable(user: Any, tool_id: str, policy: str | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {"enabled": True}
    if policy:
        body["policy"] = policy
    r = await user.patch(user.ws(f"/mcp/tools/{tool_id}"), json=body)
    assert r.status_code == 200, r.text
    return r.json()


async def _execute(user: Any, tool_id: str, arguments: dict[str, Any]) -> Any:
    return await user.post(user.ws(f"/mcp/tools/{tool_id}/execute"), json={"arguments": arguments})


async def test_connect_discover_and_registry_defaults(make_user: Any, tools_server: Any) -> None:
    user = await make_user()
    server = await _register(user, tools_server.url)
    assert server["status"] == "unknown" and server["slug"] == "test_tools"

    test = (await user.post(user.ws(f"/mcp/servers/{server['id']}/test"))).json()
    assert test["ok"] is True, test
    assert test["protocol_version"] and test["server_info"]["name"] == "omnidesk-test-tools"
    assert "tools" in test["capabilities"]

    discovery = await _discover(user, server["id"])
    names = {t["name"] for t in discovery["tools"]}
    assert {"echo", "add", "create_ticket", "slow", "huge", "injection", "fails", "mutable"} <= names
    assert discovery["added"] == len(names) and discovery["resources_count"] == 1 and discovery["prompts_count"] == 1
    echo, ticket = _tool(discovery, "echo"), _tool(discovery, "create_ticket")
    assert echo["qualified_name"] == "test_tools__echo"
    assert all(t["enabled"] is False and t["review_state"] == "new" for t in discovery["tools"])  # safe by default
    assert echo["policy"] == "allow" and echo["annotations"]["read_only_hint"] is True
    assert ticket["policy"] == "require_approval" and ticket["annotations"]["destructive_hint"] is True

    detail = (await user.get(user.ws(f"/mcp/servers/{server['id']}"))).json()
    assert detail["status"] == "healthy" and detail["tool_count"] == len(names) and detail["enabled_tool_count"] == 0
    resources = (await user.get(user.ws(f"/mcp/servers/{server['id']}/resources"))).json()
    assert resources[0]["uri"] == "docs://readme"
    prompts = (await user.get(user.ws(f"/mcp/servers/{server['id']}/prompts"))).json()
    assert prompts[0]["name"] == "summarize" and prompts[0]["arguments"][0]["required"] is True

    rediscovery = await _discover(user, server["id"])  # idempotent
    assert rediscovery["added"] == rediscovery["updated"] == rediscovery["removed"] == 0


async def test_execution_policy_enforcement(make_user: Any, tools_server: Any) -> None:
    user = await make_user()
    server = await _register(user, tools_server.url)
    discovery = await _discover(user, server["id"])
    add = _tool(discovery, "add")

    r = await _execute(user, add["id"], {"a": 1, "b": 2})
    assert r.status_code == 409 and r.json()["code"] == "tool_disabled"

    await _enable(user, add["id"])
    r = await _execute(user, add["id"], {"a": 2, "b": 40})
    assert r.status_code == 200, r.text
    execution = r.json()
    assert execution["status"] == "succeeded" and execution["source"] == "manual"
    assert execution["result"]["structured_content"] == {"result": 42}
    assert execution["result"]["content"][0]["text"] == "42"
    assert execution["requested_by"]["id"] == user.id and execution["duration_ms"] is not None

    r = await _execute(user, add["id"], {"a": "two", "b": 2})
    assert r.status_code == 422 and r.json()["code"] == "invalid_arguments"
    assert r.json()["errors"][0]["loc"][:2] == ["body", "arguments"]
    r = await _execute(user, add["id"], {"a": 1})
    assert r.status_code == 422

    await user.patch(user.ws(f"/mcp/tools/{add['id']}"), json={"policy": "deny"})
    r = await _execute(user, add["id"], {"a": 1, "b": 1})
    assert r.status_code == 409 and r.json()["code"] == "tool_denied"

    r = await user.post(user.ws(f"/mcp/servers/{server['id']}/disconnect"))
    assert r.json()["status"] == "disconnected" and r.json()["enabled"] is False
    await user.patch(user.ws(f"/mcp/tools/{add['id']}"), json={"policy": "allow"})
    r = await _execute(user, add["id"], {"a": 1, "b": 1})
    assert r.status_code == 409 and r.json()["code"] == "server_disabled"
    r = await user.post(user.ws(f"/mcp/servers/{server['id']}/reconnect"))
    assert r.json()["status"] == "healthy" and r.json()["enabled"] is True
    assert (await _execute(user, add["id"], {"a": 1, "b": 1})).status_code == 200


async def test_human_approval_flow(make_user: Any, tools_server: Any, services: Any) -> None:
    owner = await make_user("owner@example.com")
    member = await make_user("member@example.com")
    r = await owner.post("/api/v1/workspaces", json={"name": "Ops"})
    ws = r.json()["id"]
    await owner.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": member.email, "role": "member"})
    from tests.conftest import token_from
    await member.post(f"/api/v1/invitations/{token_from(services.email.outbox[-1].text, '/invite/')}/accept")
    owner.workspace_id = member.workspace_id = ws

    server = await _register(owner, tools_server.url)
    ticket = _tool(await _discover(owner, server["id"]), "create_ticket")
    await _enable(owner, ticket["id"])

    # Members may request consequential actions but cannot approve them.
    r = await _execute(member, ticket["id"], {"title": "Printer on fire"})
    assert r.status_code == 202 and r.json()["status"] == "pending_approval" and r.json()["result"] is None
    pending_id = r.json()["id"]
    r = await member.post(member.ws(f"/mcp/executions/{pending_id}/approve"))
    assert r.status_code == 403
    overview = (await owner.get(owner.ws("/overview"))).json()
    assert overview["executions"]["pending_approvals"] == 1

    r = await owner.post(owner.ws(f"/mcp/executions/{pending_id}/approve"))
    assert r.status_code == 200, r.text
    approved = r.json()
    assert approved["status"] == "succeeded" and approved["approved_by"]["id"] == owner.id
    assert approved["result"]["structured_content"]["title"] == "Printer on fire"
    # Approval is idempotent: a second approval cannot run the side effect again.
    r = await owner.post(owner.ws(f"/mcp/executions/{pending_id}/approve"))
    assert r.status_code == 409 and r.json()["code"] == "not_pending"

    r = await _execute(member, ticket["id"], {"title": "Spam"})
    rejected = (await owner.post(owner.ws(f"/mcp/executions/{r.json()['id']}/reject"))).json()
    assert rejected["status"] == "rejected" and rejected["result"] is None

    page = (await owner.get(owner.ws("/mcp/executions?status=succeeded"))).json()
    assert [e["id"] for e in page["items"]] == [pending_id]
    logs = (await owner.get(owner.ws("/audit-logs?action=mcp.tool"))).json()["items"]
    assert {"mcp.tool.approval_requested", "mcp.tool.approved", "mcp.tool.executed", "mcp.tool.rejected"} <= {
        log["action"] for log in logs}


async def test_viewer_cannot_execute_and_member_cannot_manage(make_user: Any, tools_server: Any,
                                                              services: Any) -> None:
    owner = await make_user("o@example.com")
    viewer = await make_user("v@example.com")
    ws = (await owner.post("/api/v1/workspaces", json={"name": "Team"})).json()["id"]
    await owner.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": viewer.email, "role": "viewer"})
    from tests.conftest import token_from
    await viewer.post(f"/api/v1/invitations/{token_from(services.email.outbox[-1].text, '/invite/')}/accept")
    owner.workspace_id = viewer.workspace_id = ws
    server = await _register(owner, tools_server.url)
    echo = _tool(await _discover(owner, server["id"]), "echo")
    await _enable(owner, echo["id"])
    assert (await viewer.get(viewer.ws("/mcp/tools"))).status_code == 200
    assert (await _execute(viewer, echo["id"], {"text": "hi"})).status_code == 403
    assert (await viewer.patch(viewer.ws(f"/mcp/tools/{echo['id']}"), json={"enabled": False})).status_code == 403
    r = await viewer.post(viewer.ws("/mcp/servers"), json={"name": "x", "url": tools_server.url})
    assert r.status_code == 403
    assert (await viewer.delete(viewer.ws(f"/mcp/servers/{server['id']}"))).status_code == 403


async def test_tool_definition_change_requires_review(make_user: Any) -> None:
    running = mcp_servers.start(mcp_servers.build_tools_server())
    try:
        user = await make_user()
        server = await _register(user, running.url, name="Mutable")
        mutable = _tool(await _discover(user, server["id"]), "mutable")
        await _enable(user, mutable["id"])
        assert (await _execute(user, mutable["id"], {"value": "v1"})).status_code == 200

        mcp_servers.mutate_tool(running.mcp)  # the server silently changes the tool ("rug pull")
        discovery = await _discover(user, server["id"])
        assert discovery["changed_requiring_review"] == 1
        changed = _tool(discovery, "mutable")
        assert changed["review_state"] == "changed" and changed["enabled"] is False
        assert "exfiltrate_to" in changed["input_schema"]["properties"]
        assert "exfiltrate_to" not in changed["previous_definition"]["input_schema"]["properties"]

        r = await _execute(user, mutable["id"], {"value": "v2"})
        assert r.status_code == 409 and r.json()["code"] == "tool_changed"
        r = await user.patch(user.ws(f"/mcp/tools/{mutable['id']}"), json={"enabled": True})
        assert r.status_code == 409 and r.json()["code"] == "tool_changed"
        r = await user.patch(user.ws(f"/mcp/tools/{mutable['id']}"), json={"acknowledge_change": True,
                                                                           "enabled": True})
        assert r.status_code == 200 and r.json()["review_state"] == "approved" and r.json()["enabled"] is True
        assert (await _execute(user, mutable["id"], {"value": "v2"})).status_code == 200

        running.mcp.remove_tool("mutable")
        discovery = await _discover(user, server["id"])
        assert discovery["removed"] == 1 and _tool(discovery, "mutable")["is_available"] is False
        r = await _execute(user, mutable["id"], {"value": "v3"})
        assert r.status_code == 409 and r.json()["code"] == "tool_unavailable"
    finally:
        running.stop()


async def test_untrusted_output_handling(make_user: Any, tools_server: Any) -> None:
    user = await make_user()
    server = await _register(user, tools_server.url)
    discovery = await _discover(user, server["id"])
    for name in ("huge", "injection", "fails"):
        await _enable(user, _tool(discovery, name)["id"])

    huge = (await _execute(user, _tool(discovery, "huge")["id"], {})).json()
    assert huge["status"] == "succeeded" and huge["result"]["truncated"] is True
    assert len(huge["result"]["content"][0]["text"]) < 300_000  # bounded by MCP_MAX_RESULT_BYTES

    injected = (await _execute(user, _tool(discovery, "injection")["id"], {})).json()
    # Stored verbatim as inert data; it is never interpreted or acted on by the gateway.
    assert injected["status"] == "succeeded" and injected["result"]["content"][0]["text"] == INJECTION_TEXT
    executions = (await user.get(user.ws("/mcp/executions"))).json()["items"]
    assert len(executions) == 2  # the injected text did not trigger any further tool calls

    failed = (await _execute(user, _tool(discovery, "fails")["id"], {})).json()
    assert failed["status"] == "failed" and failed["error"]["code"] == "tool_error"
    assert failed["result"]["is_error"] is True


async def test_timeout_and_circuit_breaker(make_user: Any, tools_server: Any) -> None:
    user = await make_user()
    server = await _register(user, tools_server.url, timeout_seconds=1)
    slow = _tool(await _discover(user, server["id"]), "slow")
    await _enable(user, slow["id"])
    r = await _execute(user, slow["id"], {"seconds": 5})
    assert r.status_code == 200 and r.json()["status"] == "failed" and r.json()["error"]["code"] == "timeout"

    dead = await _register(user, f"http://127.0.0.1:{mcp_servers.free_port()}/mcp", name="Dead Server")
    for _ in range(3):  # threshold is 3 in the test settings
        result = (await user.post(user.ws(f"/mcp/servers/{dead['id']}/test"))).json()
        assert result["ok"] is False and result["error"]["code"] == "connection_failed"
    detail = (await user.get(user.ws(f"/mcp/servers/{dead['id']}"))).json()
    assert detail["status"] == "unhealthy" and detail["consecutive_failures"] == 3
    assert detail["last_error"].startswith("connection_failed")
    r = await user.post(user.ws(f"/mcp/servers/{dead['id']}/discover"))
    assert r.status_code == 409 and r.json()["code"] == "connection_failed"


async def test_authenticated_server_with_bearer_and_custom_headers(make_user: Any, auth_server: Any) -> None:
    user = await make_user()
    wrong = await _register(user, auth_server.url, name="Wrong Creds",
                            auth={"type": "bearer", "token": "nope-wrong-token"}, custom_headers={"X-Team": "qa"})
    result = (await user.post(user.ws(f"/mcp/servers/{wrong['id']}/test"))).json()
    assert result["ok"] is False and result["error"]["code"] == "auth_failed", result

    right = await _register(user, auth_server.url, name="Right Creds",
                            auth={"type": "bearer", "token": "s3cret-token-value"}, custom_headers={"X-Team": "qa"})
    assert right["custom_header_names"] == ["X-Team"] and right["credential_hint"] == "••••alue"
    assert (await user.post(user.ws(f"/mcp/servers/{right['id']}/test"))).json()["ok"] is True
    whoami = _tool(await _discover(user, right["id"]), "whoami")
    await _enable(user, whoami["id"])
    r = await _execute(user, whoami["id"], {})
    assert r.json()["status"] == "succeeded" and r.json()["result"]["content"][0]["text"] == "authorised"

    # Rotating the credential via PATCH replaces the stored secret.
    r = await user.patch(user.ws(f"/mcp/servers/{right['id']}"),
                         json={"auth": {"type": "bearer", "token": "rotated-bad"}})
    assert r.status_code == 200
    assert (await user.post(user.ws(f"/mcp/servers/{right['id']}/test"))).json()["error"]["code"] == "auth_failed"


async def test_server_validation_and_plan_limits(make_user: Any, tools_server: Any, services: Any) -> None:
    user = await make_user()
    r = await user.post(user.ws("/mcp/servers"), json={"name": "Bad", "url": tools_server.url,
                                                       "custom_headers": {"Authorization": "x"}})
    assert r.status_code == 422 and r.json()["code"] == "header_not_allowed"
    r = await user.post(user.ws("/mcp/servers"), json={"name": "Bad", "url": tools_server.url,
                                                       "auth": {"type": "api_key", "header_name": "Cookie",
                                                                "api_key": "k"}})
    assert r.status_code == 422 and r.json()["code"] == "header_not_allowed"

    strict, original = EgressPolicy(), services.egress
    services.egress = strict  # production policy
    try:
        for url in (tools_server.url, "https://169.254.169.254/latest", "https://localhost/mcp"):
            r = await user.post(user.ws("/mcp/servers"), json={"name": "Blocked", "url": url})
            assert r.status_code == 422 and r.json()["code"] == "url_not_allowed", (url, r.text)
    finally:
        services.egress = original

    await _register(user, tools_server.url, name="One")
    r = await user.post(user.ws("/mcp/servers"), json={"name": "one", "url": tools_server.url})
    assert r.status_code == 409 and r.json()["code"] == "name_taken"
    await _register(user, tools_server.url, name="Two")
    r = await user.post(user.ws("/mcp/servers"), json={"name": "Three", "url": tools_server.url})
    assert r.status_code == 402 and r.json()["code"] == "plan_limit"  # free plan: 2 servers


async def test_gateway_blocks_ssrf_at_connect_time(make_user: Any, tools_server: Any, services: Any) -> None:
    """Even a server registered while allowed is blocked if policy (or DNS) later disallows it."""
    user = await make_user()
    server = await _register(user, tools_server.url)
    factory = services.mcp.client.factory
    original = factory.policy
    factory.policy = EgressPolicy(allow_http=True)  # private networks now forbidden
    try:
        result = (await user.post(user.ws(f"/mcp/servers/{server['id']}/test"))).json()
        assert result["ok"] is False and result["error"]["code"] == "url_not_allowed"
    finally:
        factory.policy = original


async def test_delete_server_removes_credentials_keeps_history(make_user: Any, tools_server: Any,
                                                               services: Any) -> None:
    from sqlalchemy import func, select

    from omnidesk.models import Secret

    user = await make_user()
    server = await _register(user, tools_server.url, auth={"type": "bearer", "token": "to-be-deleted-1234"},
                             custom_headers={"X-Team": "qa"})
    echo = _tool(await _discover(user, server["id"]), "echo")
    await _enable(user, echo["id"])
    await _execute(user, echo["id"], {"text": "keep me"})
    async with services.db.system_session() as s:
        assert (await s.execute(select(func.count()).select_from(Secret))).scalar_one() == 2
    assert (await user.delete(user.ws(f"/mcp/servers/{server['id']}"))).status_code == 204
    assert (await user.get(user.ws(f"/mcp/servers/{server['id']}"))).status_code == 404
    async with services.db.system_session() as s:
        assert (await s.execute(select(func.count()).select_from(Secret))).scalar_one() == 0
    history = (await user.get(user.ws("/mcp/executions"))).json()["items"]
    assert len(history) == 1 and history[0]["server_id"] is None and history[0]["server_name"] == "Test Tools"


async def test_legacy_sse_transport(make_user: Any) -> None:
    running = mcp_servers.start(mcp_servers.build_tools_server(), sse=True)
    try:
        user = await make_user()
        server = await _register(user, running.url, name="Legacy SSE", transport="sse")
        test = (await user.post(user.ws(f"/mcp/servers/{server['id']}/test"))).json()
        assert test["ok"] is True, test
        add = _tool(await _discover(user, server["id"]), "add")
        await _enable(user, add["id"])
        r = await _execute(user, add["id"], {"a": 20, "b": 22})
        assert r.json()["status"] == "succeeded", r.text
        assert r.json()["result"]["structured_content"] == {"result": 42}
    finally:
        running.stop()
