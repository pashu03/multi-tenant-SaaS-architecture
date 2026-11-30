"""Standard adapter interface for first-party connectors (Phase 3).

A connector declares *what* it is (definition), how a person authorizes it (OAuth provider + scopes,
or a pasted token), and implements a small async interface. The core platform never imports a
specific connector: connectors register themselves in `REGISTRY`, so new ones can be added without
modifying core code. Each connector exposes its operations as tools with JSON Schemas, so they flow
through the same policy engine, approval flow and execution log as MCP tools.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Literal, Protocol

if TYPE_CHECKING:
    from omnidesk.integrations.http import ApiClient

Status = Literal["available", "requires_approval", "in_development", "unsupported"]
Category = Literal["communication", "developer", "productivity", "marketing", "data", "business", "custom"]
OAuthProviderKey = Literal["google", "github", "linkedin"]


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
    title: str
    description: str
    input_schema: dict[str, Any]
    read_only: bool
    destructive: bool = False
    idempotent: bool = False
    open_world: bool = True

    def as_definition(self) -> dict[str, Any]:
        """Same shape the MCP registry uses, so hashing and serialization are shared."""
        annotations: dict[str, Any] = {"read_only_hint": self.read_only, "open_world_hint": self.open_world}
        if not self.read_only:
            annotations["destructive_hint"] = self.destructive
        if self.idempotent:
            annotations["idempotent_hint"] = True
        return {"name": self.name, "title": self.title, "description": self.description,
                "input_schema": self.input_schema, "output_schema": None, "annotations": annotations}


@dataclass(frozen=True)
class AccountIdentity:
    """Who the connected credentials belong to at the provider."""
    account_id: str
    label: str  # shown in the UI: email, @login, bot username…


@dataclass(frozen=True)
class CallContext:
    account_id: str


class Connector(Protocol):
    definition: ConnectorDefinition
    oauth_provider: OAuthProviderKey | None  # None: credentials are pasted (e.g. a Telegram bot token)
    scopes: tuple[str, ...]

    def tools(self) -> list[ConnectorTool]: ...

    async def identify(self, api: ApiClient) -> AccountIdentity: ...

    async def call(self, tool: str, arguments: dict[str, Any], api: ApiClient, ctx: CallContext) -> Any: ...


class TokenConnector(Connector, Protocol):
    """Connectors authorized with a pasted token instead of OAuth."""

    def validate_token(self, token: str) -> str | None: ...  # error message, or None if well-formed

    def credentials_from_token(self, token: str) -> dict[str, Any]: ...


REGISTRY: dict[str, Connector] = {}


def register(connector: Connector) -> Connector:
    if connector.definition.key in REGISTRY:
        raise ValueError(f"connector {connector.definition.key!r} already registered")
    REGISTRY[connector.definition.key] = connector
    return connector


# ---- small JSON Schema helpers used by connector tool definitions ---------------
def obj(properties: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or [],
            "additionalProperties": False}


def string(description: str, **extra: Any) -> dict[str, Any]:
    return {"type": "string", "description": description, **extra}


def integer(description: str, minimum: int, maximum: int, default: int) -> dict[str, Any]:
    return {"type": "integer", "description": description, "minimum": minimum, "maximum": maximum,
            "default": default}
