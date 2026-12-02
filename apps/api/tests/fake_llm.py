"""A scripted stand-in for an OpenAI-compatible Chat Completions API (shaped like Google Gemini's),
served over HTTP to the real `openai` SDK.

Each POST /chat/completions pops the next scripted turn and streams it back as `data:` chunks ending
with `data: [DONE]`. Like Gemini, tool calls carry an `extra_content` thought signature and the
finish reason is "stop" even when a tool is called. Requests are recorded for assertions.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from dataclasses import dataclass, field
from typing import Any

import httpx2 as httpx  # the openai SDK is built on httpx2


def text(value: str) -> dict[str, Any]:
    return {"type": "text", "text": value}


def tool_call(call_id: str, name: str, arguments: dict[str, Any] | str) -> dict[str, Any]:
    return {"type": "tool_call", "id": call_id, "name": name,
            "arguments": arguments if isinstance(arguments, str) else json.dumps(arguments)}


def signature(call_id: str) -> dict[str, Any]:
    return {"google": {"thought_signature": f"sig-{call_id}"}}


@dataclass
class FakeLlm:
    script: list[tuple[list[dict[str, Any]], str] | int] = field(default_factory=list)
    requests: list[dict[str, Any]] = field(default_factory=list)
    embedding_requests: list[dict[str, Any]] = field(default_factory=list)

    def reset(self) -> None:
        self.script.clear()
        self.requests.clear()
        self.embedding_requests.clear()

    def reply(self, parts: list[dict[str, Any]], finish: str = "stop") -> None:
        self.script.append((parts, finish))

    def fail(self, status: int) -> None:
        self.script.append(status)

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)

    def handle(self, request: httpx.Request) -> httpx.Response:
        if request.method == "POST" and request.url.path.endswith("/embeddings"):
            body = json.loads(request.content)
            self.embedding_requests.append(body)
            texts = body["input"] if isinstance(body["input"], list) else [body["input"]]
            dims = int(body.get("dimensions") or 768)
            return httpx.Response(200, json={"object": "list", "model": body.get("model"), "data": [
                {"object": "embedding", "index": i, "embedding": fake_embedding(t, dims)}
                for i, t in enumerate(texts)]})
        if request.method != "POST" or not request.url.path.endswith("/chat/completions"):
            return httpx.Response(404, json={"error": {"message": "not found"}})
        self.requests.append(json.loads(request.content))
        if not self.script:
            return httpx.Response(500, json={"error": {"message": "fake: no scripted reply"}})
        item = self.script.pop(0)
        if isinstance(item, int):
            return httpx.Response(item, json={"error": {"message": f"fake: HTTP {item}"}})
        parts, finish = item
        return httpx.Response(200, headers={"content-type": "text/event-stream"},
                              content=sse(parts, finish, self.requests[-1].get("model", "fake")).encode())


def sse(parts: list[dict[str, Any]], finish: str, model: str) -> str:
    def chunk(delta: dict[str, Any], finish_reason: str | None = None) -> dict[str, Any]:
        return {"id": "chatcmpl-fake", "object": "chat.completion.chunk", "created": 0, "model": model,
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish_reason}]}

    chunks: list[dict[str, Any]] = [chunk({"role": "assistant", "content": ""})]
    index = 0
    for part in parts:
        if part["type"] == "text":
            half = len(part["text"]) // 2
            for piece in (part["text"][:half], part["text"][half:]):
                chunks.append(chunk({"content": piece}))
        else:
            chunks.append(chunk({"tool_calls": [{
                "index": index, "id": part["id"], "type": "function",
                "function": {"name": part["name"], "arguments": part["arguments"]},
                "extra_content": signature(part["id"])}]}))
            index += 1
    chunks.append(chunk({}, finish))
    chunks.append({"id": "chatcmpl-fake", "object": "chat.completion.chunk", "created": 0, "model": model,
                   "choices": [], "usage": {"prompt_tokens": 50, "completion_tokens": 20, "total_tokens": 70}})
    return "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"


def fake_embedding(text_value: str, dims: int = 768) -> list[float]:
    """Deterministic bag-of-words vector: texts sharing words are close, unrelated texts are far apart."""
    vector = [0.0] * dims
    for word in re.findall(r"[a-z0-9]+", text_value.lower()):
        word = word[:-1] if len(word) > 3 and word.endswith("s") else word  # crude plural folding
        vector[int(hashlib.md5(word.encode()).hexdigest(), 16) % dims] += 1.0  # noqa: S324 - not security
    norm = math.sqrt(sum(v * v for v in vector)) or 1.0
    return [v / norm for v in vector]
