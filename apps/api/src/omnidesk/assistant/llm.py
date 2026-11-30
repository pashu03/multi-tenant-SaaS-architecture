"""Model provider adapter: any OpenAI-compatible Chat Completions API (default: Google Gemini).

Conversations are stored in OmniDesk's own neutral block format and translated here, so switching
providers (Gemini, Groq, OpenRouter, a local Ollama, …) is configuration only:

    stored blocks                         OpenAI-compatible messages
    user    [{"type":"text"}]          -> {"role":"user","content":"…"}
    assistant [text, tool_use…]        -> {"role":"assistant","content":"…","tool_calls":[…]}
    user    [{"type":"tool_result"}…]  -> {"role":"tool","tool_call_id":"…","content":"…"} per result

Provider-specific fields on a tool call (e.g. Gemini's `extra_content` thought signature, which
must be sent back or the next request fails with HTTP 400) are stored with the call and returned
verbatim.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

import openai
import structlog

from omnidesk.core.config import Settings

log = structlog.get_logger(__name__)

RETRYABLE_STATUS = {500, 502, 503, 504}


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any] | None  # None: the model produced arguments that aren't a JSON object
    raw_arguments: str
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class ModelTurn:
    text: str
    tool_calls: list[ToolCall]
    finish: str  # stop | tool_calls | length | content_filter
    model: str
    usage: dict[str, Any] | None = None

    def blocks(self) -> list[dict[str, Any]]:
        """Neutral storage format for this assistant turn."""
        out: list[dict[str, Any]] = []
        if self.text:
            out.append({"type": "text", "text": self.text})
        for call in self.tool_calls:
            block: dict[str, Any] = {"type": "tool_use", "id": call.id, "name": call.name,
                                     "input": call.arguments if call.arguments is not None else {}}
            if call.arguments is None:
                block["invalid_arguments"] = call.raw_arguments[:2000]
            if call.extra:
                block["provider_extra"] = call.extra
            out.append(block)
        return out


class ProviderError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def to_messages(system: str, rows: list[tuple[str, str, list[dict[str, Any]]]]) -> list[dict[str, Any]]:
    """(role, kind, content) rows in conversation order -> OpenAI-compatible messages."""
    messages: list[dict[str, Any]] = [{"role": "system", "content": system}]
    for role, kind, content in rows:
        if kind == "tool_results":
            for block in content:
                body = str(block.get("content", ""))
                messages.append({"role": "tool", "tool_call_id": block["tool_use_id"],
                                 "content": f"ERROR: {body}" if block.get("is_error") else body})
        elif role == "assistant":
            text = "".join(b.get("text", "") for b in content if b.get("type") == "text")
            calls = []
            for b in content:
                if b.get("type") != "tool_use":
                    continue
                call: dict[str, Any] = {"id": b["id"], "type": "function", "function": {
                    "name": b["name"], "arguments": b.get("invalid_arguments") or json.dumps(b.get("input") or {})}}
                call.update(b.get("provider_extra") or {})
                calls.append(call)
            message: dict[str, Any] = {"role": "assistant", "content": text or None}
            if calls:
                message["tool_calls"] = calls
            messages.append(message)
        else:
            messages.append({"role": "user",
                             "content": "".join(b.get("text", "") for b in content if b.get("type") == "text")})
    return messages


def tool_spec(name: str, description: str, parameters: dict[str, Any]) -> dict[str, Any]:
    return {"type": "function", "function": {"name": name, "description": description, "parameters": parameters}}


class LlmClient:
    def __init__(self, settings: Settings, client: openai.AsyncOpenAI | None = None) -> None:
        self.settings = settings
        key = settings.ai_api_key
        self.client = client or (openai.AsyncOpenAI(api_key=key.get_secret_value(), base_url=settings.ai_base_url,
                                                    max_retries=1, timeout=settings.ai_timeout_seconds)
                                 if key else None)

    @property
    def enabled(self) -> bool:
        return self.client is not None

    @property
    def models(self) -> list[str]:
        return [self.settings.ai_model, *[m for m in self.settings.ai_fallback_models if m != self.settings.ai_model]]

    async def close(self) -> None:
        if self.client is not None:
            await self.client.close()

    async def stream(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
                     ) -> AsyncIterator[tuple[str, Any]]:
        """Yield ("text", delta) events, then ("turn", ModelTurn). A model that is overloaded before
        producing any output is retried on the next configured fallback model."""
        assert self.client is not None
        last_error: Exception | None = None
        for model in self.models:
            produced = False
            try:
                request: dict[str, Any] = {"model": model, "messages": messages, "stream": True,
                                           "stream_options": {"include_usage": True}}
                if tools:
                    request["tools"] = tools
                if self.settings.ai_reasoning_effort:
                    request["reasoning_effort"] = self.settings.ai_reasoning_effort
                if self.settings.ai_max_tokens:
                    request["max_tokens"] = self.settings.ai_max_tokens
                stream = await self.client.chat.completions.create(**request)
                text: list[str] = []
                slots: dict[int, dict[str, Any]] = {}
                finish, usage = "stop", None
                async for chunk in stream:
                    if chunk.usage is not None:
                        usage = chunk.usage.model_dump(exclude_none=True)
                    if not chunk.choices:
                        continue
                    choice = chunk.choices[0]
                    finish = choice.finish_reason or finish
                    if choice.delta.content:
                        produced = True
                        text.append(choice.delta.content)
                        yield "text", choice.delta.content
                    for tc in choice.delta.tool_calls or []:
                        produced = True
                        slot = slots.setdefault(tc.index or 0, {"id": None, "name": "", "args": "", "extra": {}})
                        slot["id"] = tc.id or slot["id"]
                        if tc.function is not None:
                            slot["name"] += tc.function.name or ""
                            slot["args"] += tc.function.arguments or ""
                        if tc.model_extra:
                            slot["extra"].update(tc.model_extra)
                yield "turn", ModelTurn(text="".join(text), tool_calls=[_call(s) for _, s in sorted(slots.items())],
                                        finish=finish, model=model, usage=usage)
                return
            except openai.AuthenticationError as exc:
                raise ProviderError("assistant_not_configured", "The AI provider rejected the API key.") from exc
            except openai.RateLimitError as exc:
                raise ProviderError("ai_rate_limited", "The AI provider's rate limit was reached. Try again in a "
                                    "minute.") from exc
            except openai.APIStatusError as exc:
                if exc.status_code in RETRYABLE_STATUS and not produced:
                    log.info("ai_model_unavailable", model=model, status=exc.status_code)
                    last_error = exc
                    continue
                log.warning("ai_provider_error", model=model, status=exc.status_code)
                raise ProviderError("ai_unavailable", f"The AI provider returned an error (HTTP {exc.status_code})."
                                    ) from exc
            except openai.APIConnectionError as exc:
                raise ProviderError("ai_unavailable", "Couldn't reach the AI provider.") from exc
        raise ProviderError("ai_unavailable",
                            "The AI model is overloaded right now. Try again shortly.") from last_error


def _call(slot: dict[str, Any]) -> ToolCall:
    raw = slot["args"] or "{}"
    try:
        parsed = json.loads(raw)
    except ValueError:
        parsed = None
    return ToolCall(id=slot["id"] or f"call_{uuid.uuid4().hex[:24]}", name=slot["name"],
                    arguments=parsed if isinstance(parsed, dict) else None, raw_arguments=raw, extra=slot["extra"])
