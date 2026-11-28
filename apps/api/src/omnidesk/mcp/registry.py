"""Tool registry: validation, namespacing and change detection for discovered MCP tools.

Security properties:
* New tools are always registered **disabled**; a workspace admin must enable them.
* A tool's identity is its canonical definition hash (name, title, description, schemas, annotations).
  If an approved tool's definition changes ("rug pull"), it is disabled and flagged `changed` until an
  admin reviews the diff and acknowledges it.
* Tools that vanish from the server are marked unavailable rather than deleted, preserving history.
* Tool names are namespaced as `<server_slug>__<tool>` so tools from different servers never collide.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from typing import Any

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.core.security import utcnow
from omnidesk.models import McpServer, McpTool

TOOL_NAME_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,128}$")
MAX_SCHEMA_BYTES = 64 * 1024
MAX_DESCRIPTION_CHARS = 16_000
ANNOTATION_KEYS = ("read_only_hint", "destructive_hint", "idempotent_hint", "open_world_hint")


def qualified_name(server_slug: str, tool_name: str) -> str:
    return f"{server_slug}__{tool_name}"


def canonical_definition(tool: dict[str, Any]) -> dict[str, Any]:
    annotations = tool.get("annotations") or {}
    return {
        "name": tool.get("name"),
        "title": tool.get("title") or annotations.get("title"),
        "description": tool.get("description"),
        "input_schema": tool.get("input_schema") or {},
        "output_schema": tool.get("output_schema"),
        "annotations": {k: annotations.get(k) for k in ANNOTATION_KEYS if annotations.get(k) is not None},
    }


def definition_hash(definition: dict[str, Any]) -> str:
    blob = json.dumps(definition, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return "sha256:" + hashlib.sha256(blob.encode()).hexdigest()


def validate_tool(tool: dict[str, Any]) -> str | None:
    """Return a rejection reason, or None if the definition is acceptable."""
    name = tool.get("name")
    if not isinstance(name, str) or not TOOL_NAME_RE.match(name):
        return "invalid tool name"
    schema = tool.get("input_schema")
    if not isinstance(schema, dict) or schema.get("type") != "object":
        return "input schema must be a JSON object schema"
    for key in ("input_schema", "output_schema"):
        value = tool.get(key)
        if value is None:
            continue
        if len(json.dumps(value)) > MAX_SCHEMA_BYTES:
            return f"{key} is too large"
        try:
            Draft202012Validator.check_schema(value)
        except SchemaError as exc:
            return f"{key} is not a valid JSON Schema: {exc.message[:200]}"
    description = tool.get("description")
    if description is not None and (not isinstance(description, str) or len(description) > MAX_DESCRIPTION_CHARS):
        return "description is too long"
    return None


def default_policy(definition: dict[str, Any]) -> str:
    return "allow" if definition["annotations"].get("read_only_hint") is True else "require_approval"


@dataclass
class SyncStats:
    added: int = 0
    updated: int = 0
    removed: int = 0
    changed_requiring_review: int = 0
    rejected: list[dict[str, str]] = field(default_factory=list)


async def sync_tools(session: AsyncSession, server: McpServer, discovered: list[dict[str, Any]]) -> SyncStats:
    stats = SyncStats()
    now = utcnow()
    existing = {
        t.name: t for t in (await session.execute(select(McpTool).where(McpTool.server_id == server.id))).scalars()
    }
    seen: set[str] = set()
    for raw in discovered:
        reason = validate_tool(raw)
        if reason:
            stats.rejected.append({"name": str(raw.get("name"))[:128], "reason": reason})
            continue
        definition = canonical_definition(raw)
        digest = definition_hash(definition)
        name = definition["name"]
        if name in seen:
            stats.rejected.append({"name": name, "reason": "duplicate tool name"})
            continue
        seen.add(name)
        tool = existing.get(name)
        if tool is None:
            session.add(McpTool(
                workspace_id=server.workspace_id, server_id=server.id, name=name,
                qualified_name=qualified_name(server.slug, name), title=definition["title"],
                description=definition["description"], input_schema=definition["input_schema"],
                output_schema=definition["output_schema"], annotations=definition["annotations"],
                definition_hash=digest, enabled=False, policy=default_policy(definition), review_state="new",
                is_available=True, last_seen_at=now,
            ))
            stats.added += 1
            continue
        tool.last_seen_at = now
        if not tool.is_available:
            tool.is_available = True
        if tool.definition_hash != digest:
            previous = canonical_definition({
                "name": tool.name, "title": tool.title, "description": tool.description,
                "input_schema": tool.input_schema, "output_schema": tool.output_schema,
                "annotations": tool.annotations,
            })
            tool.title = definition["title"]
            tool.description = definition["description"]
            tool.input_schema = definition["input_schema"]
            tool.output_schema = definition["output_schema"]
            tool.annotations = definition["annotations"]
            tool.definition_hash = digest
            if tool.review_state == "new":
                tool.policy = default_policy(definition) if not tool.enabled else tool.policy
            else:
                tool.previous_definition = previous
                tool.review_state = "changed"
                tool.enabled = False
                stats.changed_requiring_review += 1
            stats.updated += 1
    for name, tool in existing.items():
        if name not in seen and tool.is_available:
            tool.is_available = False
            stats.removed += 1
    await session.flush()
    return stats
