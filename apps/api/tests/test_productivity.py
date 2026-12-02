"""AI memory, tasks, calendar and notifications."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import update

from omnidesk.core.security import utcnow
from omnidesk.models import McpServer, Task
from tests.fake_llm import FakeLlm
from tests.fake_llm import text as llm_text


@pytest.fixture
def llm(fake_llm: FakeLlm) -> FakeLlm:
    fake_llm.reset()
    return fake_llm


async def _team(owner: Any, member: Any, services: Any, role: str = "member") -> str:
    from tests.test_workspaces import _invite_and_join, _team

    ws = await _team(owner)
    await _invite_and_join(owner, member, ws, role, services)
    owner.workspace_id = member.workspace_id = ws
    return ws


async def _inbox(user: Any) -> list[dict[str, Any]]:
    return (await user.get(user.ws("/notifications"))).json()["items"]


# ---------------------------------------------------------------- AI memory
async def test_memory_guard_prompt_and_suggestions(make_user: Any, services: Any, llm: FakeLlm) -> None:
    user = await make_user()
    for secret in ("my password is Hunter2Hunter2", "api_key = sk_live_abcdefghijklmnop",
                   "card 4111 1111 1111 1111", "token: ghp_abcdefghijklmnopqrstuvwxyz0123"):
        r = await user.post(user.ws("/memories"), json={"content": secret})
        assert r.status_code == 422 and r.json()["code"] == "sensitive_content", secret
    r = await user.post(user.ws("/memories"), json={"kind": "preference", "content": "Prefers answers in bullets"})
    assert r.status_code == 201
    memory = r.json()
    await user.post(user.ws("/memories"), json={"kind": "project", "content": "Leads the Atlas migration"})

    async def prompt_for(text: str) -> str:
        conv = (await user.post(user.ws("/assistant/conversations"))).json()["id"]
        llm.reply([llm_text("ok")])
        await user.post(user.ws(f"/assistant/conversations/{conv}/messages"), json={"text": text})
        return llm.requests[-1]["messages"][0]["content"]

    system = await prompt_for("hello")
    assert "<memories>" in system and "Prefers answers in bullets" in system and "Atlas migration" in system
    await user.patch(user.ws(f"/memories/{memory['id']}"), json={"enabled": False})
    assert "Prefers answers in bullets" not in await prompt_for("again")
    assert (await user.patch(user.ws("/memories/settings"), json={"enabled": False})).json() == {"enabled": False}
    assert "<memories>" not in await prompt_for("and again")
    listed = (await user.get(user.ws("/memories"))).json()
    assert listed["enabled"] is False and len(listed["items"]) == 2

    conv = (await user.get(user.ws("/assistant/conversations"))).json()[0]["id"]
    llm.reply([llm_text('[{"kind": "profile", "content": "Works at Acme as a PM"},'
                        ' {"kind": "note", "content": "password: Secret123456"}]')])
    r = await user.post(user.ws("/memories/suggest"), json={"conversation_id": conv})
    assert r.status_code == 200
    assert r.json()["suggestions"] == [{"kind": "profile", "content": "Works at Acme as a PM"}]  # secret dropped
    export = await user.get(user.ws("/memories/export"))
    assert "attachment" in export.headers["content-disposition"] and len(export.json()["memories"]) == 2
    assert (await user.delete(user.ws("/memories"))).status_code == 204
    assert (await user.get(user.ws("/memories"))).json()["items"] == []


async def test_memory_is_private(make_user: Any, services: Any) -> None:
    owner, member = await make_user("o@example.com"), await make_user("m@example.com")
    await _team(owner, member, services)
    mine = (await owner.post(owner.ws("/memories"), json={"content": "Owner's private fact"})).json()
    assert (await member.get(member.ws("/memories"))).json()["items"] == []
    assert (await member.delete(member.ws(f"/memories/{mine['id']}"))).status_code == 404


# ---------------------------------------------------------------- tasks
async def test_tasks_board_assignment_visibility_and_reminders(make_user: Any, services: Any) -> None:
    owner, member = await make_user("owner@example.com"), await make_user("member@example.com")
    await _team(owner, member, services)
    shared = (await owner.post(owner.ws("/tasks"), json={
        "title": "Prepare Q4 deck", "priority": "high", "visibility": "workspace", "assignee_id": member.id,
        "due_at": (utcnow() - timedelta(hours=1)).isoformat(),
        "source": {"type": "email", "label": "From Ada"}})).json()
    assert shared["overdue"] is True and shared["assignee"]["id"] == member.id
    private = (await owner.post(owner.ws("/tasks"), json={"title": "Personal errand"})).json()
    assigned = await _inbox(member)
    assert [n["kind"] for n in assigned] == ["task_assigned"] and "Prepare Q4 deck" in assigned[0]["body"]
    assert private["id"] not in {t["id"] for t in (await member.get(member.ws("/tasks"))).json()}
    bad = await owner.post(owner.ws("/tasks"), json={"title": "x", "assignee_id": owner.workspace_id})
    assert bad.status_code == 422 and bad.json()["code"] == "invalid_assignee"

    moved = (await member.post(member.ws("/tasks/reorder"), json={"moves": [
        {"id": shared["id"], "status": "done", "position": 10}]})).json()
    assert moved[0]["status"] == "done" and moved[0]["completed_at"] and moved[0]["overdue"] is False
    overdue = (await owner.get(owner.ws("/tasks?due=overdue"))).json()
    assert overdue == []

    reminder = (await owner.post(owner.ws("/tasks"), json={
        "title": "Call the vendor", "remind_at": (utcnow() - timedelta(minutes=1)).isoformat()})).json()
    assert await services.productivity.task_reminders() == 1
    assert await services.productivity.task_reminders() == 0  # once only
    await services.notifier.drain()
    inbox = await _inbox(owner)
    assert inbox[0]["kind"] == "task_due" and inbox[0]["link"].endswith(f"?task={reminder['id']}")
    assert any(m.subject == "Reminder: Call the vendor" for m in services.email.outbox)
    # moving the reminder lets it fire again
    await owner.patch(owner.ws(f"/tasks/{reminder['id']}"),
                      json={"remind_at": (utcnow() - timedelta(seconds=5)).isoformat()})
    assert await services.productivity.task_reminders() == 1
    assert (await member.delete(member.ws(f"/tasks/{reminder['id']}"))).status_code == 404  # private: invisible


async def test_task_suggestions_count_ai_credits(make_user: Any, services: Any, llm: FakeLlm) -> None:
    user = await make_user()
    llm.reply([llm_text('```json\n[{"title": "Send the contract", "priority": "urgent", "due_at": '
                        '"2026-12-05T10:00:00Z"}, {"title": ""}]\n```')])
    r = await user.post(user.ws("/tasks/suggest"), json={"text": "Please send the contract by Friday."})
    assert r.status_code == 200
    assert r.json()["suggestions"] == [{"title": "Send the contract", "description": "", "priority": "urgent",
                                        "due_at": "2026-12-05T10:00:00Z"}]
    assert "never" not in llm.requests[-1]["messages"][1]["content"]
    async with services.db.session(workspace_id=user.workspace_id) as session:
        assert await services.assistant.credits_used(session, user.workspace_id) == 1


# ---------------------------------------------------------------- calendar
async def test_calendar_conflicts_and_availability(make_user: Any, services: Any) -> None:
    user = await make_user()
    await user.patch("/api/v1/me", json={"timezone": "Asia/Kolkata"})
    base = (utcnow() + timedelta(days=2)).replace(hour=4, minute=30, second=0, microsecond=0)  # 10:00 IST
    one = (await user.post(user.ws("/calendar/events"), json={
        "title": "Standup", "start": base.isoformat(), "end": (base + timedelta(minutes=60)).isoformat()})).json()
    two = (await user.post(user.ws("/calendar/events"), json={
        "title": "Design review", "start": (base + timedelta(minutes=30)).isoformat(),
        "end": (base + timedelta(minutes=90)).isoformat()})).json()
    events = (await user.get(user.ws("/calendar/events"), params={
        "start": (base - timedelta(days=1)).isoformat(), "end": (base + timedelta(days=1)).isoformat()})).json()
    by_id = {e["id"]: e for e in events["events"]}
    assert by_id[one["event"]["id"]]["conflicts_with"] == [two["event"]["id"]]
    assert events["sources"] == [{"source": "google", "status": "not_connected", "error": None}]
    too_long = await user.get(user.ws("/calendar/events"), params={
        "start": base.isoformat(), "end": (base + timedelta(days=90)).isoformat()})
    assert too_long.status_code == 422

    day = base.date().isoformat()
    slots = (await user.post(user.ws("/calendar/availability"), json={
        "start_date": day, "end_date": day, "duration_minutes": 60, "weekdays": [0, 1, 2, 3, 4, 5, 6],
        "working_hours": {"start": "09:00", "end": "12:00"}})).json()
    assert slots["timezone"] == "Asia/Kolkata"
    starts = [s["start"] for s in slots["slots"]]
    # 09:00-10:00 IST free; 10:00-11:30 busy (two overlapping meetings); 11:30-12:00 too short for an hour
    assert len(starts) == 1 and starts[0].startswith(f"{day}T03:30:00")

    r = await user.post(user.ws("/calendar/events"), json={"title": "x", "start": base.isoformat(),
                                                          "end": base.isoformat(), "target": "google"})
    assert r.status_code == 409 and r.json()["code"] == "not_connected"
    assert (await user.delete(user.ws(f"/calendar/events/{one['event']['id']}"))).status_code == 204


# ---------------------------------------------------------------- notifications
async def test_approval_and_workflow_notifications(make_user: Any, services: Any, tools_server: Any) -> None:
    owner, member = await make_user("owner@example.com"), await make_user("member@example.com")
    await _team(owner, member, services)
    server = (await owner.post(owner.ws("/mcp/servers"), json={"name": "Tools", "url": tools_server.url})).json()
    tools = (await owner.post(owner.ws(f"/mcp/servers/{server['id']}/discover"))).json()["tools"]
    ticket = next(t for t in tools if t["name"] == "create_ticket")
    await owner.patch(owner.ws(f"/mcp/tools/{ticket['id']}"), json={"enabled": True})
    r = await member.post(member.ws(f"/mcp/tools/{ticket['id']}/execute"), json={"arguments": {"title": "Bug"}})
    assert r.status_code == 202
    owner_inbox = await _inbox(owner)
    assert [n["kind"] for n in owner_inbox] == ["approval_requested"] and await _inbox(member) == []
    assert (await owner.get(owner.ws("/notifications/count"))).json() == {"unread": 1}

    wf = (await owner.post(owner.ws("/workflows"), json={"name": "Fetcher", "graph": {
        "nodes": [{"id": "trigger", "type": "trigger", "position": {"x": 0, "y": 0}, "config": {"kind": "manual"}},
                  {"id": "fetch", "type": "http", "position": {"x": 0, "y": 1},
                   "config": {"url": "http://127.0.0.1:9/down"}}],
        "edges": [{"id": "e", "source": "trigger", "target": "fetch", "source_handle": None}]}})).json()
    await owner.post(owner.ws(f"/workflows/{wf['id']}/runs"), json={})
    for _ in range(5):
        if await services.workflows.tick() == 0:
            break
    kinds = [n["kind"] for n in await _inbox(owner)]
    assert kinds[0] == "workflow_failed"
    await services.notifier.drain()
    assert any("workflow run failed" in m.subject.lower() for m in services.email.outbox)

    first = (await _inbox(owner))[0]
    assert (await owner.post(owner.ws(f"/notifications/{first['id']}/read"))).status_code == 204
    assert (await owner.get(owner.ws("/notifications/count"))).json() == {"unread": 1}
    assert (await owner.post(owner.ws("/notifications/read-all"))).status_code == 204
    assert (await owner.get(owner.ws("/notifications/count"))).json() == {"unread": 0}
    assert (await member.post(member.ws(f"/notifications/{first['id']}/read"))).status_code == 404
    assert (await owner.delete(owner.ws(f"/notifications/{first['id']}"))).status_code == 204


async def test_preferences_and_integration_alerts(make_user: Any, services: Any) -> None:
    owner = await make_user()
    prefs = (await owner.get(owner.ws("/notifications/preferences"))).json()
    assert prefs["task_due"] == {"in_app": True, "email": True}
    assert prefs["integration_alert"] == {"in_app": True, "email": False}
    updated = (await owner.patch(owner.ws("/notifications/preferences"),
                                 json={"task_due": {"in_app": False, "email": False}})).json()
    assert updated["task_due"] == {"in_app": False, "email": False}
    await owner.post(owner.ws("/tasks"), json={"title": "Quiet", "remind_at": utcnow().isoformat()})
    await services.productivity.task_reminders()
    assert await _inbox(owner) == []
    async with services.db.system_session() as session:
        assert (await session.execute(update(Task).values(remind_at=None))).rowcount == 1

    await owner.post(owner.ws("/mcp/servers"), json={"name": "Flaky", "url": "http://127.0.0.1:9/mcp"})
    async with services.db.system_session() as session:
        await session.execute(update(McpServer).values(status="unhealthy", last_checked_at=utcnow(),
                                                       last_error="connection_failed: refused"))
    assert await services.productivity.integration_alerts() == 1
    await services.productivity.integration_alerts()  # deduplicated per server per day
    alerts = [n for n in await _inbox(owner) if n["kind"] == "integration_alert"]
    assert len(alerts) == 1 and "Flaky" in alerts[0]["title"]
