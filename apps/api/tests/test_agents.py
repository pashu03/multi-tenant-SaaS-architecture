"""AI Agents: saved, bounded assistants — tool scoping, approval modes, step limits, sharing, privacy."""

from __future__ import annotations

from typing import Any

import pytest

from tests.conftest import token_from
from tests.fake_llm import FakeLlm, text, tool_call
from tests.fake_providers import TELEGRAM_TOKEN, TELEGRAM_TOKEN_2, FakeProviders
from tests.test_assistant import events, names

LIST = "app:telegram/list_chats"
SEND = "app:telegram/send_message"


@pytest.fixture
def llm(fake_llm: FakeLlm, fake_providers: FakeProviders) -> FakeLlm:
    fake_llm.reset()
    fake_providers.reset()
    return fake_llm


async def _telegram(user: Any, token: str = TELEGRAM_TOKEN) -> None:
    r = await user.post(user.ws("/connections/telegram/token"), json={"token": token})
    assert r.status_code == 201, r.text


async def _agent(user: Any, **body: Any) -> dict[str, Any]:
    r = await user.post(user.ws("/agents"), json={"name": "Bot helper", "instructions": "Be brief.", **body})
    assert r.status_code == 201, r.text
    return r.json()


async def _run(user: Any, agent_id: str, task: str) -> list[tuple[str, dict[str, Any]]]:
    r = await user.post(user.ws(f"/agents/{agent_id}/runs"), json={"text": task})
    assert r.status_code == 200, r.text
    return events(r.text)


def offered(request: dict[str, Any]) -> list[str]:
    return sorted(t["function"]["name"] for t in request.get("tools", []))


async def test_agent_crud_tool_options_and_scoped_run(make_user: Any, llm: FakeLlm) -> None:
    user = await make_user()
    await _telegram(user)
    options = {o["key"]: o for o in (await user.get(user.ws("/agents/tool-options"))).json()}
    assert options[LIST]["read_only"] is True and options[LIST]["app"] == "Telegram"
    assert options[SEND]["needs_approval"] is True

    agent = await _agent(user, tools=[LIST], description="Answers questions about my bot")
    assert agent["is_mine"] and agent["can_edit"] and agent["missing_tools"] == []
    assert agent["approval_mode"] == "policy" and agent["max_steps"] == 6 and agent["visibility"] == "private"
    r = await user.post(user.ws("/agents"), json={"name": "bad", "tools": ["github/oops"]})
    assert r.status_code == 422

    llm.reply([tool_call("c1", "telegram__list_chats", {})])
    llm.reply([text("One chat: Sahil.")])
    evts = await _run(user, agent["id"], "Who wrote to my bot?")
    assert evts[0][0] == "run" and names(evts)[1:] == ["tool_call", "tool_result", "text", "text", "done"]
    run_id = evts[0][1]["conversation_id"]

    first = llm.requests[0]
    assert offered(first) == ["telegram__list_chats"]  # only the agent's tool, not send_message
    system = first["messages"][0]["content"]
    assert 'agent "Bot helper"' in system and "<agent_instructions>\nBe brief.\n</agent_instructions>" in system
    execs = (await user.get(user.ws("/mcp/executions"))).json()["items"]
    assert execs[0]["source"] == "agent" and execs[0]["status"] == "succeeded"

    runs = (await user.get(user.ws(f"/agents/{agent['id']}/runs"))).json()
    assert [r["id"] for r in runs] == [run_id] and runs[0]["title"] == "Who wrote to my bot?"
    assert (await user.get(user.ws("/assistant/conversations"))).json() == []  # runs aren't chats
    listed = (await user.get(user.ws("/agents"))).json()
    assert listed[0]["run_count"] == 1 and listed[0]["last_run_at"]

    # A follow-up in the run keeps the agent's scope.
    llm.reply([text("Done.")])
    r = await user.post(user.ws(f"/assistant/conversations/{run_id}/messages"), json={"text": "Thanks"})
    assert r.status_code == 200 and offered(llm.requests[-1]) == ["telegram__list_chats"]

    r = await user.patch(user.ws(f"/agents/{agent['id']}"), json={"name": "Renamed", "max_steps": 3})
    assert r.json()["name"] == "Renamed" and r.json()["max_steps"] == 3
    assert (await user.delete(user.ws(f"/agents/{agent['id']}"))).status_code == 204
    assert (await user.get(user.ws(f"/assistant/conversations/{run_id}"))).status_code == 404  # runs go too


async def test_always_ask_and_read_only_modes(make_user: Any, llm: FakeLlm) -> None:
    user = await make_user()
    await _telegram(user)
    careful = await _agent(user, tools=[LIST, SEND], approval_mode="always")
    llm.reply([tool_call("c1", "telegram__list_chats", {})])
    evts = await _run(user, careful["id"], "list chats")
    # list_chats is normally "allow", but this agent asks before every action.
    assert names(evts)[1:] == ["tool_call", "tool_result", "approval_required", "done"]
    assert "approval" in llm.requests[0]["messages"][0]["content"]

    reader = await _agent(user, tools=[LIST, SEND], approval_mode="read_only")
    llm.reply([text("ok")])
    await _run(user, reader["id"], "anything")
    assert offered(llm.requests[-1]) == ["telegram__list_chats"]  # write tools never offered


async def test_step_limit_stops_the_run(make_user: Any, llm: FakeLlm) -> None:
    user = await make_user()
    await _telegram(user)
    agent = await _agent(user, tools=[LIST], max_steps=1)
    llm.reply([tool_call("c1", "telegram__list_chats", {})])
    evts = await _run(user, agent["id"], "loop forever")
    assert evts[-2] == ("error", {"code": "agent_step_limit",
                                  "message": "The agent stopped after its limit of 1 step."})
    assert len(llm.requests) == 1


async def test_shared_agent_runs_with_each_members_own_accounts(make_user: Any, llm: FakeLlm, services: Any,
                                                                fake_providers: FakeProviders) -> None:
    owner, member = await make_user(full_name="Prasad"), await make_user(full_name="Sahil")
    ws = (await owner.post("/api/v1/workspaces", json={"name": "Team"})).json()["id"]
    await owner.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": member.email, "role": "member"})
    token = token_from(services.email.outbox[-1].text, "/invite/")
    assert (await member.post(f"/api/v1/invitations/{token}/accept")).status_code == 200
    owner.workspace_id = member.workspace_id = ws
    await _telegram(owner, TELEGRAM_TOKEN)

    shared = await _agent(owner, name="Team digest", tools=[LIST], visibility="workspace")
    private = await _agent(owner, name="Mine only", tools=[LIST])
    seen = {a["name"]: a for a in (await member.get(member.ws("/agents"))).json()}
    assert set(seen) == {"Team digest"} and seen["Team digest"]["can_edit"] is False
    assert seen["Team digest"]["created_by"]["full_name"] == "Prasad"
    assert seen["Team digest"]["missing_tools"] == [LIST]  # Sahil hasn't connected Telegram yet
    assert (await member.get(member.ws(f"/agents/{private['id']}"))).status_code == 404
    assert (await member.patch(member.ws(f"/agents/{shared['id']}"), json={"name": "x"})).status_code == 403

    # Without his own Telegram, the agent has no tools for Sahil — it never borrows Prasad's.
    llm.reply([text("I can't reach Telegram for you.")])
    await _run(member, shared["id"], "who wrote?")
    assert offered(llm.requests[-1]) == []

    await _telegram(member, TELEGRAM_TOKEN_2)
    llm.reply([tool_call("c9", "telegram_2__list_chats", {})])
    llm.reply([text("done")])
    fake_providers.calls.clear()
    evts = await _run(member, shared["id"], "who wrote?")
    assert evts[2][1]["status"] == "succeeded"
    used = [c.url for c in fake_providers.calls if "getUpdates" in c.url]
    assert used and all(TELEGRAM_TOKEN_2 in u for u in used)  # Sahil's own bot
    # Runs are personal: Prasad doesn't see Sahil's run.
    assert (await owner.get(owner.ws(f"/agents/{shared['id']}/runs"))).json() == []


async def test_viewer_cannot_create_agents(make_user: Any, services: Any) -> None:
    owner, viewer = await make_user(), await make_user()
    ws = (await owner.post("/api/v1/workspaces", json={"name": "Team"})).json()["id"]
    await owner.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": viewer.email, "role": "viewer"})
    token = token_from(services.email.outbox[-1].text, "/invite/")
    await viewer.post(f"/api/v1/invitations/{token}/accept")
    viewer.workspace_id = ws
    assert (await viewer.post(viewer.ws("/agents"), json={"name": "x"})).status_code == 403
