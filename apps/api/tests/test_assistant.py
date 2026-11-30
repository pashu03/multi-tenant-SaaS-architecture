"""AI Command Center: streaming chat, tool use through the policy engine, approvals, privacy, quotas.

The model provider is replaced by tests/fake_llm.py, an OpenAI-compatible fake shaped like Google
Gemini and served over HTTP to the real `openai` SDK, so both the SDK's stream parsing and the exact
request OmniDesk sends are exercised.
"""

from __future__ import annotations

import json
from typing import Any

import pytest

from tests.conftest import token_from
from tests.fake_llm import FakeLlm, text, tool_call
from tests.fake_providers import TELEGRAM_TOKEN, FakeProviders


@pytest.fixture
def llm(fake_llm: FakeLlm, fake_providers: FakeProviders) -> FakeLlm:
    fake_llm.reset()
    fake_providers.reset()
    return fake_llm


def events(body: str) -> list[tuple[str, dict[str, Any]]]:
    out = []
    for chunk in body.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in chunk.splitlines() if ": " in line)
        if "event" in lines:
            out.append((lines["event"], json.loads(lines["data"])))
    return out


def names(evts: list[tuple[str, dict[str, Any]]]) -> list[str]:
    return [e for e, _ in evts]


async def _conversation(user: Any) -> str:
    r = await user.post(user.ws("/assistant/conversations"))
    assert r.status_code == 201, r.text
    return str(r.json()["id"])


async def _say(user: Any, conv: str, message: str) -> list[tuple[str, dict[str, Any]]]:
    r = await user.post(user.ws(f"/assistant/conversations/{conv}/messages"), json={"text": message})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("text/event-stream")
    return events(r.text)


async def _telegram(user: Any) -> None:
    r = await user.post(user.ws("/connections/telegram/token"), json={"token": TELEGRAM_TOKEN})
    assert r.status_code == 201, r.text


async def test_chat_streams_text_and_sends_the_right_request(make_user: Any, llm: FakeLlm) -> None:
    user = await make_user(full_name="Prasad Nikam")
    conv = await _conversation(user)
    llm.reply([text("Hello Prasad! How can I help?")])
    evts = await _say(user, conv, "Hi there")
    assert names(evts) == ["text", "text", "done"]
    assert "".join(d["delta"] for e, d in evts if e == "text") == "Hello Prasad! How can I help?"
    assert evts[-1][1]["status"] == "idle"

    sent = llm.requests[-1]
    assert sent["model"] == "gemini-test-model" and sent["stream"] is True
    assert sent["stream_options"] == {"include_usage": True}
    assert sent["messages"][0]["role"] == "system"
    assert "untrusted" in sent["messages"][0]["content"] and "Prasad Nikam" in sent["messages"][0]["content"]
    assert sent["messages"][1:] == [{"role": "user", "content": "Hi there"}]
    assert "tools" not in sent  # nothing connected yet

    detail = (await user.get(user.ws(f"/assistant/conversations/{conv}"))).json()
    assert detail["title"] == "Hi there" and detail["status"] == "idle"
    assert [(m["role"], m["parts"][0]["text"]) for m in detail["messages"]] == [
        ("user", "Hi there"), ("assistant", "Hello Prasad! How can I help?")]
    # The second turn replays the full history.
    llm.reply([text("Sure.")])
    await _say(user, conv, "Thanks")
    assert [m["role"] for m in llm.requests[-1]["messages"]] == ["system", "user", "assistant", "user"]
    assert llm.requests[-1]["messages"][2] == {"role": "assistant", "content": "Hello Prasad! How can I help?"}


async def test_tool_call_runs_and_signature_is_sent_back(make_user: Any, llm: FakeLlm) -> None:
    user = await make_user()
    await _telegram(user)
    status = (await user.get(user.ws("/assistant/status"))).json()
    assert status["model"] == "gemini-test-model"
    tools = {t["name"]: t for t in status["tools"]}
    assert tools["telegram__list_chats"]["needs_approval"] is False
    assert tools["telegram__send_message"]["needs_approval"] is True

    conv = await _conversation(user)
    # Like Gemini: finish_reason "stop" even though a tool was called.
    llm.reply([text("Let me check."), tool_call("call_1", "telegram__list_chats", {})], "stop")
    llm.reply([text("You have one chat, with Sahil.")])
    evts = await _say(user, conv, "Who messaged my bot?")
    assert names(evts) == ["text", "text", "tool_call", "tool_result", "text", "text", "done"]
    assert evts[2][1]["name"] == "telegram__list_chats" and evts[2][1]["source"].startswith("Telegram")
    assert evts[3][1]["status"] == "succeeded"

    offered = {t["function"]["name"]: t for t in llm.requests[0]["tools"]}
    assert offered["telegram__list_chats"]["type"] == "function"
    assert "approves" in offered["telegram__send_message"]["function"]["description"]
    assert offered["telegram__send_message"]["function"]["parameters"]["type"] == "object"

    second = llm.requests[1]["messages"]
    assistant, result = second[-2], second[-1]
    assert assistant["role"] == "assistant" and assistant["content"] == "Let me check."
    call = assistant["tool_calls"][0]
    assert call["id"] == "call_1" and call["function"] == {"name": "telegram__list_chats", "arguments": "{}"}
    # The provider's thought signature is returned verbatim (Gemini rejects the request without it).
    assert call["extra_content"] == {"google": {"thought_signature": "sig-call_1"}}
    assert result["role"] == "tool" and result["tool_call_id"] == "call_1" and "Sahil" in result["content"]

    execs = (await user.get(user.ws("/mcp/executions"))).json()["items"]
    assert execs[0]["source"] == "assistant" and execs[0]["status"] == "succeeded"
    detail = (await user.get(user.ws(f"/assistant/conversations/{conv}"))).json()
    tool_part = detail["messages"][1]["parts"][1]
    assert tool_part["type"] == "tool_call" and tool_part["execution"]["status"] == "succeeded"


async def test_consequential_tool_waits_for_approval_then_resumes(make_user: Any, llm: FakeLlm,
                                                                  fake_providers: FakeProviders) -> None:
    user = await make_user()
    await _telegram(user)
    conv = await _conversation(user)
    llm.reply([tool_call("call_send", "telegram__send_message", {"chat_id": 555, "text": "Hello Sahil"})])
    evts = await _say(user, conv, "Tell Sahil hello on Telegram")
    assert names(evts) == ["tool_call", "tool_result", "approval_required", "done"]
    assert evts[-1][1]["status"] == "awaiting_approval"
    execution = evts[2][1]["executions"][0]
    assert execution["status"] == "pending_approval" and execution["source"] == "assistant"
    assert not [c for c in fake_providers.calls if c.url.endswith("/sendMessage")]  # nothing sent yet

    r = await user.post(user.ws(f"/assistant/conversations/{conv}/messages"), json={"text": "and also..."})
    assert r.status_code == 409 and r.json()["code"] == "approval_pending"
    r = await user.post(user.ws(f"/assistant/conversations/{conv}/continue"))
    assert r.status_code == 409 and r.json()["code"] == "approval_pending"

    r = await user.post(user.ws(f"/mcp/executions/{execution['id']}/approve"))
    assert r.json()["status"] == "succeeded", r.text
    llm.reply([text("Done, I sent it.")])
    r = await user.post(user.ws(f"/assistant/conversations/{conv}/continue"))
    assert r.status_code == 200 and names(events(r.text)) == ["text", "text", "done"]
    answer = llm.requests[-1]["messages"][-1]
    assert answer["role"] == "tool" and answer["tool_call_id"] == "call_send"
    assert not answer["content"].startswith("ERROR")
    assert llm.requests[-1]["messages"][-2]["tool_calls"][0]["extra_content"]  # signature kept across the pause
    assert [c for c in fake_providers.calls if c.url.endswith("/sendMessage")]
    assert (await user.get(user.ws(f"/assistant/conversations/{conv}"))).json()["status"] == "idle"

    # A rejected action is reported back to the model as not run.
    llm.reply([tool_call("call_2", "telegram__send_message", {"chat_id": 555, "text": "again"})])
    evts = await _say(user, conv, "Send it again")
    pending = evts[2][1]["executions"][0]["id"]
    assert (await user.post(user.ws(f"/mcp/executions/{pending}/reject"))).json()["status"] == "rejected"
    llm.reply([text("OK, I won't send it.")])
    await user.post(user.ws(f"/assistant/conversations/{conv}/continue"))
    answer = llm.requests[-1]["messages"][-1]
    assert answer["content"].startswith("ERROR") and "rejected" in answer["content"]


async def test_unknown_tools_and_bad_arguments_are_answered_with_errors(make_user: Any, llm: FakeLlm) -> None:
    user = await make_user()
    await _telegram(user)
    conv = await _conversation(user)
    llm.reply([tool_call("call_a", "github__delete_everything", {}),
               tool_call("call_b", "telegram__get_recent_messages", {"limit": 5000}),
               tool_call("call_c", "telegram__list_chats", "not json")])
    llm.reply([text("Those didn't work.")])
    evts = await _say(user, conv, "do things")
    results = {d["tool_use_id"]: d for e, d in evts if e == "tool_result"}
    assert "No tool named" in results["call_a"]["error"]
    assert results["call_b"]["status"] == "blocked" and "invalid_arguments" in results["call_b"]["error"]
    assert "JSON object" in results["call_c"]["error"]
    answers = [m for m in llm.requests[-1]["messages"] if m["role"] == "tool"]
    assert [a["tool_call_id"] for a in answers] == ["call_a", "call_b", "call_c"]
    assert all(a["content"].startswith("ERROR") for a in answers)
    # The malformed arguments are replayed exactly as the model produced them.
    replayed = llm.requests[-1]["messages"][-4]["tool_calls"][2]["function"]["arguments"]
    assert replayed == "not json"


async def test_overloaded_model_falls_back_to_the_next_one(make_user: Any, llm: FakeLlm) -> None:
    user = await make_user()
    conv = await _conversation(user)
    llm.fail(503)
    llm.reply([text("Answered by the fallback.")])
    evts = await _say(user, conv, "hello")
    assert names(evts) == ["text", "text", "done"]
    assert [r["model"] for r in llm.requests] == ["gemini-test-model", "gemini-test-fallback"]
    llm.fail(503)
    llm.fail(503)
    evts = await _say(user, conv, "again")
    assert evts[0] == ("error", {"code": "ai_unavailable",
                                 "message": "The AI model is overloaded right now. Try again shortly."})


async def test_conversations_and_tools_are_private(make_user: Any, llm: FakeLlm, services: Any) -> None:
    owner, member = await make_user(), await make_user()
    ws = (await owner.post("/api/v1/workspaces", json={"name": "Team"})).json()["id"]
    await owner.post(f"/api/v1/workspaces/{ws}/invitations", json={"email": member.email, "role": "member"})
    token = token_from(services.email.outbox[-1].text, "/invite/")
    assert (await member.post(f"/api/v1/invitations/{token}/accept")).status_code == 200
    owner.workspace_id = member.workspace_id = ws
    await _telegram(owner)

    conv = await _conversation(owner)
    llm.reply([text("hi")])
    await _say(owner, conv, "secret question")
    assert (await member.get(member.ws(f"/assistant/conversations/{conv}"))).status_code == 404
    assert (await member.get(member.ws("/assistant/conversations"))).json() == []
    r = await member.post(member.ws(f"/assistant/conversations/{conv}/messages"), json={"text": "x"})
    assert r.status_code == 404
    # The member's assistant can't use the owner's Telegram.
    assert (await member.get(member.ws("/assistant/status"))).json()["tools"] == []


async def test_plan_credits_and_missing_configuration(make_user: Any, llm: FakeLlm, services: Any,
                                                      monkeypatch: pytest.MonkeyPatch) -> None:
    user = await make_user()
    conv = await _conversation(user)

    async def used_up(*_a: Any) -> int:
        return 100

    monkeypatch.setattr(services.assistant, "credits_used", used_up)
    evts = await _say(user, conv, "hello")
    assert evts[0] == ("error", {"code": "ai_credit_limit",
                                 "message": "Your Free plan's 100 AI requests this month are used up."})
    assert llm.requests == []  # nothing was sent to the model
    monkeypatch.undo()

    monkeypatch.setattr(services.assistant.llm, "client", None)
    r = await user.post(user.ws(f"/assistant/conversations/{conv}/messages"), json={"text": "hello"})
    assert r.status_code == 503 and r.json()["code"] == "assistant_not_configured"
    assert (await user.get(user.ws("/assistant/status"))).json()["enabled"] is False


async def test_provider_failure_is_reported_and_conversation_recovers(make_user: Any, llm: FakeLlm) -> None:
    user = await make_user()
    conv = await _conversation(user)
    llm.fail(401)
    evts = await _say(user, conv, "hello")
    assert evts[0] == ("error", {"code": "assistant_not_configured",
                                 "message": "The AI provider rejected the API key."})
    assert (await user.get(user.ws(f"/assistant/conversations/{conv}"))).json()["status"] == "idle"
    llm.fail(429)
    assert (await _say(user, conv, "again"))[0][1]["code"] == "ai_rate_limited"
    llm.reply([text("Back online.")])
    assert names(await _say(user, conv, "retry")) == ["text", "text", "done"]
