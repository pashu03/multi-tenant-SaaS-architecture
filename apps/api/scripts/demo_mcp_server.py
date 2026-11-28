"""DEVELOPMENT ONLY — a small local MCP server for trying the gateway without external accounts.

    cd apps/api && uv run python scripts/demo_mcp_server.py        # http://127.0.0.1:8765/mcp

Connecting to it requires MCP_ALLOW_HTTP=true and MCP_ALLOW_PRIVATE_NETWORKS=true on the API
(development only). Its tools are pure functions with no external side effects.
"""

from __future__ import annotations

import argparse
from datetime import UTC, datetime

import uvicorn
from mcp.server.mcpserver import MCPServer
from mcp.types import ToolAnnotations

server = MCPServer(name="omnidesk-demo", version="1.0.0",
                   instructions="Demo tools for local OmniDesk development. No external side effects.")


@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def echo(text: str) -> str:
    """Return the text unchanged."""
    return text


@server.tool(annotations=ToolAnnotations(read_only_hint=True, idempotent_hint=True))
def add(a: int, b: int) -> int:
    """Add two integers."""
    return a + b


@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def current_time(timezone_offset_hours: int = 0) -> str:
    """Return the current UTC time, optionally shifted by an offset in hours."""
    now = datetime.now(UTC)
    return now.replace(hour=(now.hour + timezone_offset_hours) % 24).isoformat()


@server.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False))
def draft_note(title: str, body: str, priority: int = 3) -> dict[str, object]:
    """Pretend to create a note (requires approval by default because it is not read-only)."""
    return {"id": "demo-note-1", "title": title, "priority": priority, "chars": len(body)}


@server.resource("demo://readme", name="readme", description="About this demo server", mime_type="text/markdown")
def readme() -> str:
    return "# OmniDesk demo MCP server\nTools: echo, add, current_time, draft_note."


@server.prompt(name="summarize", description="Ask for a summary of some text")
def summarize(text: str) -> str:
    return f"Summarize the following text in three bullet points:\n\n{text}"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    app = server.streamable_http_app(stateless_http=True, json_response=True)
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="info")
