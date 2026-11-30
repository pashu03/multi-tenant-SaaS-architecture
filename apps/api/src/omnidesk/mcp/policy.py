"""Deterministic execution policy. The language model is never the security boundary: every tool call,
whatever its source (manual, assistant, agent, workflow), passes through `evaluate`."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from omnidesk.models import AppConnection, McpServer, McpTool


class ExecutionBlocked(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class Decision:
    needs_approval: bool


def evaluate(server: McpServer, tool: McpTool, now: datetime) -> Decision:
    if not server.enabled:
        raise ExecutionBlocked("server_disabled", "This MCP server is disconnected.")
    if server.circuit_open_until is not None and server.circuit_open_until > now:
        raise ExecutionBlocked("circuit_open", "This MCP server is failing repeatedly; calls are paused briefly.")
    if not server.enabled_capabilities.get("tools", True):
        raise ExecutionBlocked("tool_disabled", "Tool execution is disabled for this server.")
    if not tool.is_available:
        raise ExecutionBlocked("tool_unavailable", "The server no longer provides this tool.")
    if tool.review_state == "changed":
        raise ExecutionBlocked("tool_changed", "This tool's definition changed and must be reviewed first.")
    if not tool.enabled:
        raise ExecutionBlocked("tool_disabled", "This tool is disabled.")
    if tool.policy == "deny":
        raise ExecutionBlocked("tool_denied", "Workspace policy denies this tool.")
    return Decision(needs_approval=tool.policy == "require_approval")


def evaluate_connection(connection: AppConnection, tool: McpTool) -> Decision:
    """Same rules for native app connections. Ownership is checked by the API layer."""
    if connection.status == "expired":
        raise ExecutionBlocked("connection_expired", "This app's authorization expired. Reconnect it.")
    if not tool.is_available:
        raise ExecutionBlocked("tool_unavailable", "This app no longer provides this action.")
    if not tool.enabled:
        raise ExecutionBlocked("tool_disabled", "This action is turned off.")
    if tool.policy == "deny":
        raise ExecutionBlocked("tool_denied", "Your policy denies this action.")
    return Decision(needs_approval=tool.policy == "require_approval")
