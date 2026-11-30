"""DEVELOPMENT ONLY: a tiny OpenAI-compatible model server for exercising the assistant end to end
offline, without any key or cost.

    uv run python scripts/fake_llm_server.py               # listens on 127.0.0.1:8899
    AI_API_KEY=fake AI_BASE_URL=http://127.0.0.1:8899/v1/ uv run uvicorn ...

Behaviour: if the person mentions "add" and an `*__add` tool is offered, it calls it with a=2, b=3;
after a tool result it summarises the result; otherwise it echoes the message.
"""

from __future__ import annotations

import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tests.fake_llm import sse


def reply_for(body: dict[str, Any]) -> list[dict[str, Any]]:
    last = body["messages"][-1]
    if last["role"] == "tool":
        return [{"type": "text", "text": f"Here is what I found: {str(last.get('content'))[:200]}"}]
    said = str(last.get("content") or "")
    tool = next((t["function"]["name"] for t in body.get("tools", []) if t["function"]["name"].endswith("__add")),
                None)
    if tool and "add" in said.lower():
        return [{"type": "text", "text": "Let me add those."},
                {"type": "tool_call", "id": f"call_{int(time.time() * 1000)}", "name": tool,
                 "arguments": json.dumps({"a": 2, "b": 3})}]
    return [{"type": "text", "text": f"You said: {said}"}]


class Handler(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))))
        payload = sse(reply_for(body), "stop", body.get("model", "fake")).encode()
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("content-length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *_args: Any) -> None:
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8899
    print(f"fake OpenAI-compatible model on http://127.0.0.1:{port}/v1/", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
