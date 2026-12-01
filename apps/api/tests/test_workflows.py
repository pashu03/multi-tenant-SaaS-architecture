"""Workflow Automation: editing, versions, the durable engine, approvals, retries, triggers, safety."""

from __future__ import annotations

import asyncio
from datetime import timedelta
from typing import Any

import httpx2
import pytest
from sqlalchemy import func, select, text, update

from omnidesk.core.security import utcnow
from omnidesk.models import McpExecution, Secret, Workflow, WorkflowRun, WorkflowRunStep
from tests.fake_llm import FakeLlm
from tests.fake_llm import text as llm_text
from tests.fake_providers import TELEGRAM_TOKEN, FakeProviders
from tests.test_workspaces import _invite_and_join, _team

LIST = "app:telegram/list_chats"
SEND = "app:telegram/send_message"


@pytest.fixture
def fakes(fake_llm: FakeLlm, fake_providers: FakeProviders, services: Any) -> FakeProviders:
    fake_llm.reset()
    fake_providers.reset()
    services.workflows.http_transport = None
    return fake_providers


def n(nid: str, ntype: str, config: dict[str, Any], **extra: Any) -> dict[str, Any]:
    return {"id": nid, "type": ntype, "position": {"x": 0, "y": 0}, "config": config, **extra}


def e(source: str, target: str, handle: str | None = None) -> dict[str, Any]:
    return {"id": f"{source}-{target}", "source": source, "target": target, "source_handle": handle}


MANUAL = n("trigger", "trigger", {"kind": "manual"})


async def _create(user: Any, nodes: list[dict[str, Any]], edges: list[dict[str, Any]], name: str = "Flow",
                  ) -> dict[str, Any]:
    r = await user.post(user.ws("/workflows"), json={"name": name, "graph": {"nodes": nodes, "edges": edges}})
    assert r.status_code == 201, r.text
    return r.json()


async def _start(user: Any, workflow_id: str, payload: dict[str, Any] | None = None) -> str:
    r = await user.post(user.ws(f"/workflows/{workflow_id}/runs"), json={"input": payload or {}})
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "queued"
    return str(r.json()["id"])


async def _drain(services: Any, limit: int = 10) -> None:
    for _ in range(limit):
        if await services.workflows.tick() == 0:
            return


async def _run(user: Any, run_id: str) -> dict[str, Any]:
    r = await user.get(user.ws(f"/workflow-runs/{run_id}"))
    assert r.status_code == 200, r.text
    return r.json()


def _steps(run: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {st["node_id"]: st for st in run["steps"]}


async def _fast_forward(services: Any, run_id: str) -> None:
    """Pretend the waiting time (delay / retry backoff) has passed."""
    past = utcnow() - timedelta(seconds=1)
    async with services.db.system_session() as s:
        await s.execute(update(WorkflowRunStep).where(WorkflowRunStep.run_id == run_id,
                                                      WorkflowRunStep.status == "waiting").values(resume_at=past))
        await s.execute(update(WorkflowRun).where(WorkflowRun.id == run_id,
                                                  WorkflowRun.run_after.is_not(None)).values(run_after=past))


async def _telegram(user: Any) -> None:
    r = await user.post(user.ws("/connections/telegram/token"), json={"token": TELEGRAM_TOKEN})
    assert r.status_code == 201, r.text


# ---------------------------------------------------------------- editing, validation, versions
async def test_create_validate_version_restore_export_import_delete(make_user: Any, services: Any) -> None:
    user = await make_user()
    r = await user.post(user.ws("/workflows"), json={"name": "Blank"})
    assert r.status_code == 201
    blank = r.json()
    assert blank["enabled"] is False and blank["version"] == 1 and blank["trigger_kind"] == "manual"
    assert blank["valid"] is False and any("at least one step" in i["message"] for i in blank["issues"])
    r = await user.patch(user.ws(f"/workflows/{blank['id']}"), json={"enabled": True})
    assert r.status_code == 422 and r.json()["code"] == "workflow_invalid"

    graph = {"nodes": [MANUAL, n("shape", "transform", {"fields": [{"key": "x", "value": "1"}]})],
             "edges": [e("trigger", "shape")]}
    r = await user.patch(user.ws(f"/workflows/{blank['id']}"), json={"graph": graph})
    assert r.json()["version"] == 2 and r.json()["valid"] is True and r.json()["issues"] == []
    r = await user.patch(user.ws(f"/workflows/{blank['id']}"), json={"graph": graph})
    assert r.json()["version"] == 2  # unchanged graph: no new version
    versions = (await user.get(user.ws(f"/workflows/{blank['id']}/versions"))).json()
    assert [v["version"] for v in versions] == [2, 1] and versions[0]["node_count"] == 2

    r = await user.post(user.ws(f"/workflows/{blank['id']}/versions/1/restore"))
    assert r.json()["version"] == 3 and len(r.json()["graph"]["nodes"]) == 1

    broken = {"nodes": [MANUAL, n("a", "transform", {"fields": []}), n("b", "condition", {"operator": "nope"}),
                        n("orphan", "output", {"value": 1})],
              "edges": [e("trigger", "a"), e("a", "b"), e("b", "a")]}
    issues = (await user.patch(user.ws(f"/workflows/{blank['id']}"), json={"graph": broken})).json()["issues"]
    messages = " | ".join(i["message"] for i in issues)
    assert "loop" in messages and "Add 1 to 30 fields" in messages and "Choose a comparison" in messages
    assert any(i["node_id"] == "orphan" for i in issues)

    template = (await user.post(user.ws("/workflows"), json={"name": "Digest", "template_key": "pr_digest"})).json()
    assert template["trigger_kind"] == "schedule" and "09:00" in template["trigger_summary"]
    assert any(i["field"] == "config.tool_key" for i in template["issues"])  # GitHub isn't connected
    templates = (await user.get(user.ws("/workflows/templates"))).json()
    assert {"pr_digest", "weekly_dev_report", "meeting_triage", "api_business_report", "critical_alerts"} <= {
        t["key"] for t in templates}

    export = await user.get(user.ws(f"/workflows/{template['id']}/export"))
    assert export.status_code == 200 and "attachment" in export.headers["content-disposition"]
    imported = await user.post(user.ws("/workflows/import"), json={"document": export.json()})
    assert imported.status_code == 201 and imported.json()["name"] == "Digest"
    assert imported.json()["enabled"] is False
    bad = await user.post(user.ws("/workflows/import"), json={"document": {"hello": 1}})
    assert bad.status_code == 400 and bad.json()["code"] == "invalid_import"

    assert (await user.delete(user.ws(f"/workflows/{blank['id']}"))).status_code == 204
    assert (await user.get(user.ws(f"/workflows/{blank['id']}"))).status_code == 404
    listed = (await user.get(user.ws("/workflows"))).json()
    assert {w["name"] for w in listed} == {"Digest"} and len(listed) == 2


# ---------------------------------------------------------------- engine: data flow and branching
async def test_conditions_filters_templates_and_output(make_user: Any, services: Any) -> None:
    user = await make_user()
    nodes = [
        MANUAL,
        n("shape", "transform", {"fields": [{"key": "total", "value": "{{trigger.amount}}"},
                                            {"key": "who", "value": "{{trigger.customer.name}}"},
                                            {"key": "items", "value": "{{trigger.items}}"}]}),
        n("big", "condition", {"left": "{{steps.shape.total}}", "operator": "greater_than", "right": "100"}),
        n("vip", "transform", {"fields": [{"key": "tier", "value": "vip"}]}),
        n("done_vip", "output", {"value": "{{steps.shape.who}} is {{steps.vip.tier}} ({{steps.shape.items.1}})"}),
        n("regular", "output", {"value": "regular"}),
        n("only_eu", "filter", {"left": "{{trigger.region}}", "operator": "equals", "right": "eu"}),
        n("eu_note", "transform", {"fields": [{"key": "note", "value": "EU order"}]}),
    ]
    edges = [e("trigger", "shape"), e("shape", "big"), e("big", "vip", "true"), e("big", "regular", "false"),
             e("vip", "done_vip"), e("trigger", "only_eu"), e("only_eu", "eu_note")]
    wf = await _create(user, nodes, edges)
    assert wf["valid"] is True, wf["issues"]
    run_id = await _start(user, wf["id"], {"amount": "250", "customer": {"name": "Ada"}, "region": "us",
                                           "items": ["pen", "ink"]})
    await _drain(services)
    run = await _run(user, run_id)
    assert run["status"] == "succeeded", run
    assert run["output"] == "Ada is vip (ink)"
    steps = _steps(run)
    assert steps["shape"]["output"]["items"] == ["pen", "ink"]  # a lone template keeps its type
    assert steps["big"]["output"] == {"result": True}
    assert steps["regular"]["status"] == "skipped"
    assert steps["only_eu"]["output"] == {"result": False} and steps["eu_note"]["status"] == "skipped"


# ---------------------------------------------------------------- app actions, approvals, exactly once
async def test_actions_use_owner_connection_and_write_waits_for_approval(make_user: Any, services: Any,
                                                                         fakes: FakeProviders) -> None:
    user = await make_user()
    await _telegram(user)
    nodes = [MANUAL,
             n("chats", "tool", {"tool_key": LIST, "arguments": {}}),
             n("send", "tool", {"tool_key": SEND, "arguments": {"chat_id": "{{steps.chats.data.chats.0.id}}",
                                                               "text": "Hi {{trigger.name}}"}}),
             n("done", "output", {"value": "{{steps.send.data.message_id}}"})]
    wf = await _create(user, nodes, [e("trigger", "chats"), e("chats", "send"), e("send", "done")])
    assert wf["valid"] is True, wf["issues"]
    run_id = await _start(user, wf["id"], {"name": "Sahil"})
    await _drain(services)
    run = await _run(user, run_id)
    steps = _steps(run)
    assert run["status"] == "waiting" and steps["chats"]["status"] == "succeeded"
    assert steps["send"]["waiting_for"] == "action_approval"
    execution = steps["send"]["execution"]
    assert execution["status"] == "pending_approval" and execution["source"] == "workflow"
    assert execution["arguments"] == {"chat_id": 555, "text": "Hi Sahil"}  # "555" coerced to the schema's integer
    assert fakes.find("POST", "https://api.telegram.org/bot") and not [
        c for c in fakes.calls if c.url.endswith("/sendMessage")]

    await _drain(services)  # nothing happens until a person decides
    assert (await _run(user, run_id))["status"] == "waiting"
    r = await user.post(user.ws(f"/mcp/executions/{execution['id']}/approve"))
    assert r.status_code == 200 and r.json()["status"] == "succeeded"
    await _drain(services)
    run = await _run(user, run_id)
    assert run["status"] == "succeeded" and run["output"] == 11
    sends = [c for c in fakes.calls if c.url.endswith("/sendMessage")]
    assert len(sends) == 1

    # Crash recovery: pretend the engine died right after the action ran, before recording the step.
    async with services.db.system_session() as s:
        await s.execute(update(WorkflowRunStep).where(WorkflowRunStep.run_id == run_id,
                                                      WorkflowRunStep.node_id.in_(("send", "done")))
                        .values(status="running", finished_at=None))
        await s.execute(text("DELETE FROM workflow_run_steps WHERE run_id = :r AND node_id = 'done'"),
                        {"r": run_id})
        await s.execute(update(WorkflowRun).where(WorkflowRun.id == run_id).values(
            status="running", finished_at=None, lease_until=utcnow() - timedelta(seconds=1)))
    await _drain(services)
    run = await _run(user, run_id)
    assert run["status"] == "succeeded" and run["output"] == 11
    assert len([c for c in fakes.calls if c.url.endswith("/sendMessage")]) == 1  # never sent twice
    async with services.db.system_session() as s:
        count = (await s.execute(select(func.count()).select_from(McpExecution).where(
            McpExecution.source == "workflow", McpExecution.tool_name == "send_message"))).scalar_one()
    assert count == 1


async def test_rejecting_an_action_or_cancelling_stops_the_run(make_user: Any, services: Any,
                                                               fakes: FakeProviders) -> None:
    user = await make_user()
    await _telegram(user)
    nodes = [MANUAL, n("send", "tool", {"tool_key": SEND, "arguments": {"chat_id": 555, "text": "hello"}})]
    wf = await _create(user, nodes, [e("trigger", "send")])
    rejected_run = await _start(user, wf["id"])
    cancelled_run = await _start(user, wf["id"])
    await _drain(services)
    first = _steps(await _run(user, rejected_run))["send"]["execution"]["id"]
    await user.post(user.ws(f"/mcp/executions/{first}/reject"))
    await _drain(services)
    run = await _run(user, rejected_run)
    assert run["status"] == "failed" and run["error"]["code"] == "rejected" and run["error"]["node_id"] == "send"

    r = await user.post(user.ws(f"/workflow-runs/{cancelled_run}/cancel"))
    assert r.status_code == 200
    await _drain(services)
    run = await _run(user, cancelled_run)
    assert run["status"] == "cancelled" and _steps(run)["send"]["status"] == "cancelled"
    assert _steps(run)["send"]["execution"]["status"] == "rejected"  # the pending approval was withdrawn
    assert not [c for c in fakes.calls if c.url.endswith("/sendMessage")]
    r = await user.post(user.ws(f"/workflow-runs/{cancelled_run}/cancel"))
    assert r.status_code == 409 and r.json()["code"] == "not_active"


async def test_human_approval_step(make_user: Any, services: Any) -> None:
    user = await make_user()
    nodes = [MANUAL, n("gate", "approval", {"message": "Ship version {{trigger.v}}?"}),
             n("done", "output", {"value": "{{steps.gate.approved_by.full_name}}"})]
    wf = await _create(user, nodes, [e("trigger", "gate"), e("gate", "done")])
    approve_run, reject_run = await _start(user, wf["id"], {"v": 2}), await _start(user, wf["id"], {"v": 3})
    await _drain(services)
    for run_id in (approve_run, reject_run):
        gate = _steps(await _run(user, run_id))["gate"]
        assert gate["status"] == "waiting" and gate["waiting_for"] == "approval"
    gate = _steps(await _run(user, approve_run))["gate"]
    assert gate["output"]["message"] == "Ship version 2?"
    r = await user.post(user.ws(f"/workflow-runs/{approve_run}/steps/{gate['id']}/approve"))
    assert r.status_code == 200
    again = await user.post(user.ws(f"/workflow-runs/{approve_run}/steps/{gate['id']}/approve"))
    assert again.status_code == 409 and again.json()["code"] == "not_pending"
    other = _steps(await _run(user, reject_run))["gate"]
    await user.post(user.ws(f"/workflow-runs/{reject_run}/steps/{other['id']}/reject"))
    await _drain(services)
    assert (await _run(user, approve_run))["output"] == "Test User"
    rejected = await _run(user, reject_run)
    assert rejected["status"] == "failed" and rejected["error"]["code"] == "rejected"
    assert "done" not in _steps(rejected)


# ---------------------------------------------------------------- HTTP, retries, secrets, delays
async def test_http_retries_with_backoff_and_secret_headers(make_user: Any, services: Any) -> None:
    user = await make_user()
    seen: list[httpx2.Request] = []
    answers = [500, 503, 200]

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        status = answers.pop(0) if answers else 500
        return httpx2.Response(status, json={"revenue": 42} if status == 200 else {"error": "busy"})

    services.workflows.http_transport = httpx2.MockTransport(handler)
    nodes = [MANUAL, n("fetch", "http", {
        "method": "POST", "url": "http://127.0.0.1:9/report?day={{trigger.day}}", "headers": {"X-Team": "ops"},
        "body": '{"day": "{{trigger.day}}"}', "timeout_seconds": 5,
        "secret_header": {"name": "Authorization", "value": "Bearer s3cret-token-1234"}},
        retry={"max_attempts": 3, "backoff_seconds": 60}),
        n("done", "output", {"value": "{{steps.fetch.body.revenue}}"})]
    wf = await _create(user, nodes, [e("trigger", "fetch"), e("fetch", "done")])
    shown = next(x for x in wf["graph"]["nodes"] if x["id"] == "fetch")["config"]["secret_header"]
    assert shown == {"name": "Authorization", "has_value": True, "hint": "••••1234"}
    assert "s3cret" not in str(wf)
    export = (await user.get(user.ws(f"/workflows/{wf['id']}/export"))).json()
    assert "s3cret" not in str(export) and "secret_id" not in str(export)
    async with services.db.system_session() as s:
        assert (await s.execute(select(func.count()).select_from(Secret).where(
            Secret.purpose == "workflow_http_header"))).scalar_one() == 1

    run_id = await _start(user, wf["id"], {"day": "2026-12-01"})
    await _drain(services)
    fetch = _steps(await _run(user, run_id))["fetch"]
    assert fetch["status"] == "waiting" and fetch["waiting_for"] == "retry" and fetch["attempt"] == 1
    assert fetch["error"]["code"] == "http_error"
    for expected_attempt in (2, 3):
        await _fast_forward(services, run_id)
        await _drain(services)
        fetch = _steps(await _run(user, run_id))["fetch"]
        assert fetch["attempt"] == expected_attempt
    run = await _run(user, run_id)
    assert run["status"] == "succeeded" and run["output"] == 42 and len(seen) == 3
    assert seen[0].headers["authorization"] == "Bearer s3cret-token-1234" and seen[0].headers["x-team"] == "ops"
    assert seen[0].url.params["day"] == "2026-12-01" and seen[0].content == b'{"day":"2026-12-01"}'

    # Saving the graph back unchanged keeps the stored secret.
    wf2 = (await user.patch(user.ws(f"/workflows/{wf['id']}"), json={"graph": wf["graph"]})).json()
    assert next(x for x in wf2["graph"]["nodes"] if x["id"] == "fetch")["config"]["secret_header"]["has_value"]

    answers.clear()  # every call now fails
    failing = await _start(user, wf["id"], {"day": "x"})
    await _drain(services)
    for _ in range(2):
        await _fast_forward(services, failing)
        await _drain(services)
    run = await _run(user, failing)
    assert run["status"] == "failed" and run["error"]["code"] == "http_error"
    assert _steps(run)["fetch"]["attempt"] == 3 and _steps(run)["fetch"]["output"]["status"] == 500


async def test_http_step_blocks_private_networks_in_production_policy(make_user: Any, services: Any) -> None:
    from omnidesk.core.net import EgressPolicy

    user = await make_user()
    wf = await _create(user, [MANUAL, n("fetch", "http", {"url": "http://169.254.169.254/latest/meta-data"})],
                       [e("trigger", "fetch")])
    original = services.workflows.egress
    services.workflows.egress = EgressPolicy()
    try:
        run_id = await _start(user, wf["id"])
        await _drain(services)
    finally:
        services.workflows.egress = original
    run = await _run(user, run_id)
    assert run["status"] == "failed" and run["error"]["code"] == "url_not_allowed"


async def test_delay_waits_durably_then_continues(make_user: Any, services: Any) -> None:
    user = await make_user()
    nodes = [MANUAL, n("wait", "delay", {"seconds": 3600}), n("done", "output", {"value": "later"})]
    wf = await _create(user, nodes, [e("trigger", "wait"), e("wait", "done")])
    run_id = await _start(user, wf["id"])
    await _drain(services)
    run = await _run(user, run_id)
    wait = _steps(run)["wait"]
    assert run["status"] == "waiting" and wait["waiting_for"] == "delay" and wait["resume_at"]
    await _drain(services)
    assert (await _run(user, run_id))["status"] == "waiting"  # not before its time
    await _fast_forward(services, run_id)
    await _drain(services)
    run = await _run(user, run_id)
    assert run["status"] == "succeeded" and _steps(run)["wait"]["output"] == {"waited_seconds": 3600}


# ---------------------------------------------------------------- AI steps
async def test_ai_step_json_output_and_credits(make_user: Any, services: Any, fake_llm: FakeLlm,
                                               fakes: FakeProviders) -> None:
    user = await make_user()
    nodes = [MANUAL, n("classify", "ai", {"prompt": "Is this urgent? {{trigger.text}}", "output": "json"}),
             n("urgent", "condition", {"left": "{{steps.classify.json.urgent}}", "operator": "is_true"}),
             n("yes", "output", {"value": "urgent"}), n("no", "output", {"value": "calm"})]
    wf = await _create(user, nodes, [e("trigger", "classify"), e("classify", "urgent"), e("urgent", "yes", "true"),
                                     e("urgent", "no", "false")])
    fake_llm.reply([llm_text('```json\n{"urgent": true}\n```')])
    run_id = await _start(user, wf["id"], {"text": "Server is down!"})
    await _drain(services)
    run = await _run(user, run_id)
    assert run["status"] == "succeeded" and run["output"] == "urgent", run
    request = fake_llm.requests[-1]
    assert "Server is down!" in request["messages"][-1]["content"] and "tools" not in request
    assert "valid JSON" in request["messages"][0]["content"]
    async with services.db.session(user_id=None, workspace_id=user.workspace_id) as s:
        assert await services.assistant.credits_used(s, user.workspace_id) == 1


# ---------------------------------------------------------------- triggers
async def test_webhook_trigger_idempotency_and_token(make_user: Any, services: Any, new_client: Any) -> None:
    user = await make_user()
    nodes = [n("trigger", "trigger", {"kind": "webhook"}),
             n("done", "output", {"value": "{{trigger.body.order}}/{{trigger.query.src}}"})]
    wf = await _create(user, nodes, [e("trigger", "done")])
    assert wf["trigger_kind"] == "webhook" and wf["webhook_url"].startswith("http://localhost:3000/api/v1/hooks/")
    path = wf["webhook_url"].removeprefix("http://localhost:3000")
    anon = new_client()
    r = await anon.post(path, json={"order": 7})
    assert r.status_code == 409 and r.json()["code"] == "workflow_disabled"
    assert (await user.patch(user.ws(f"/workflows/{wf['id']}"), json={"enabled": True})).status_code == 200

    first = await anon.post(f"{path}?src=shop", json={"order": 7}, headers={"Idempotency-Key": "evt-1"})
    second = await anon.post(f"{path}?src=shop", json={"order": 7}, headers={"Idempotency-Key": "evt-1"})
    assert first.status_code == second.status_code == 202
    assert first.json()["duplicate"] is False and second.json()["duplicate"] is True
    assert first.json()["run_id"] == second.json()["run_id"]
    await _drain(services)
    assert (await _run(user, first.json()["run_id"]))["output"] == "7/shop"

    wrong = path.rsplit("/", 1)[0] + "/not-the-token"
    assert (await anon.post(wrong, json={})).status_code == 404
    rotated = (await user.post(user.ws(f"/workflows/{wf['id']}/webhook/rotate"))).json()
    assert rotated["webhook_url"] != wf["webhook_url"]
    assert (await anon.post(path, json={})).status_code == 404  # the old URL stops working
    runs = (await user.get(user.ws(f"/workflows/{wf['id']}/runs"))).json()["items"]
    assert len(runs) == 1 and runs[0]["trigger"] == "webhook"


async def test_schedule_fires_each_slot_exactly_once(make_user: Any, services: Any) -> None:
    user = await make_user()
    nodes = [n("trigger", "trigger", {"kind": "schedule", "schedule": {"mode": "interval", "every_minutes": 15}}),
             n("done", "output", {"value": "{{trigger.scheduled_for}}"})]
    wf = await _create(user, nodes, [e("trigger", "done")])
    assert wf["next_run_at"] is None  # disabled workflows aren't scheduled
    enabled = (await user.patch(user.ws(f"/workflows/{wf['id']}"), json={"enabled": True})).json()
    assert enabled["next_run_at"] and enabled["trigger_summary"] == "Every 15 minutes"
    slot = utcnow().replace(microsecond=0) - timedelta(minutes=1)
    async with services.db.system_session() as s:
        await s.execute(update(Workflow).where(Workflow.id == wf["id"]).values(next_run_at=slot))
    # Two runners racing on the same due schedule create a single run.
    await asyncio.gather(services.workflows.fire_schedules(), services.workflows.fire_schedules())
    await services.workflows.fire_schedules()
    async with services.db.system_session() as s:
        runs = (await s.execute(select(WorkflowRun).where(WorkflowRun.workflow_id == wf["id"]))).scalars().all()
        next_at = (await s.execute(select(Workflow.next_run_at).where(Workflow.id == wf["id"]))).scalar_one()
    assert len(runs) == 1 and runs[0].trigger == "schedule" and runs[0].input == {"scheduled_for": slot.isoformat()}
    assert next_at > utcnow()
    await _drain(services)
    assert (await _run(user, str(runs[0].id)))["output"] == slot.isoformat()


# ---------------------------------------------------------------- privacy, permissions, limits
async def test_workflows_are_private_to_their_owner(make_user: Any, services: Any) -> None:
    owner = await make_user("owner@example.com")
    member = await make_user("member@example.com")
    viewer = await make_user("viewer@example.com")
    ws = await _team(owner)
    await _invite_and_join(owner, member, ws, "member", services)
    await _invite_and_join(owner, viewer, ws, "viewer", services)
    for u in (owner, member, viewer):
        u.workspace_id = ws
    wf = await _create(owner, [MANUAL, n("done", "output", {"value": 1})], [e("trigger", "done")])
    run_id = await _start(owner, wf["id"])
    assert (await member.get(member.ws(f"/workflows/{wf['id']}"))).status_code == 404
    assert (await member.get(member.ws("/workflows"))).json() == []
    assert (await member.post(member.ws(f"/workflows/{wf['id']}/runs"), json={})).status_code == 404
    assert (await member.get(member.ws(f"/workflow-runs/{run_id}"))).status_code == 404
    assert (await viewer.post(viewer.ws("/workflows"), json={"name": "x"})).status_code == 403


async def test_monthly_run_limit(make_user: Any, services: Any) -> None:
    user = await make_user()
    wf = await _create(user, [MANUAL, n("done", "output", {"value": 1})], [e("trigger", "done")])
    async with services.db.system_session() as s:
        await s.execute(text("UPDATE plans SET limits = jsonb_set(limits, '{workflow_runs_monthly}', '1') "
                             "WHERE key = 'free'"))
    try:
        await _start(user, wf["id"])
        r = await user.post(user.ws(f"/workflows/{wf['id']}/runs"), json={})
        assert r.status_code == 402 and r.json()["code"] == "plan_limit"
    finally:
        async with services.db.system_session() as s:
            await s.execute(text("UPDATE plans SET limits = jsonb_set(limits, '{workflow_runs_monthly}', '100') "
                                 "WHERE key = 'free'"))
