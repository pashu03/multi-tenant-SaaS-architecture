"""Standard adapter interface for first-party connectors (Phase 3+).

A connector declares *what* it is (definition) and implements a small async interface. The core
platform never imports a specific connector: connectors register themselves in `REGISTRY`, and new
ones can be added without modifying core code. Each connector exposes its operations as tools with
JSON Schemas, so they flow through the same policy engine, approval flow and execution log as MCP tools.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

Status = Literal["available", "requires_approval", "in_development", "unsupported"]
Category = Literal["communication", "developer", "productivity", "marketing", "data", "business", "custom"]


@dataclass(frozen=True)
class ConnectorDefinition:
    key: str
    name: str
    description: str
    category: Category
    auth_type: str  # oauth2 | api_key | connection_string | mcp | webhook | none
    capabilities: tuple[str, ...]
    status: Status
    status_note: str | None = None
    docs_url: str | None = None
    connect_via: Literal["native", "mcp"] = "native"
    scopes: tuple[str, ...] = field(default_factory=tuple)


@dataclass(frozen=True)
class ConnectorTool:
    name: str
    description: str
    input_schema: dict[str, Any]
    read_only: bool
    destructive: bool = False


class Connector(Protocol):
    definition: ConnectorDefinition

    def tools(self) -> list[ConnectorTool]: ...

    async def health(self, credentials: dict[str, Any]) -> bool: ...

    async def call(self, tool: str, arguments: dict[str, Any], credentials: dict[str, Any]) -> dict[str, Any]: ...


REGISTRY: dict[str, Connector] = {}


def register(connector: Connector) -> Connector:
    if connector.definition.key in REGISTRY:
        raise ValueError(f"connector {connector.definition.key!r} already registered")
    REGISTRY[connector.definition.key] = connector
    return connector
