"""Workflow persistence helpers: secrets in HTTP steps, trigger state, export documents."""

from __future__ import annotations

import copy
import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.core.security import hash_token, new_token, utcnow
from omnidesk.models import Workflow
from omnidesk.services.secrets import DatabaseSecretStore, secret_hint
from omnidesk.workflows.graph import trigger_config
from omnidesk.workflows.schedule import next_run

EXPORT_FORMAT = "omnidesk.workflow/v1"


def _http_nodes(graph: dict[str, Any]) -> list[dict[str, Any]]:
    return [n for n in graph.get("nodes", []) if isinstance(n, dict) and n.get("type") == "http"
            and isinstance(n.get("config"), dict)]


def secret_ids(graph: dict[str, Any]) -> set[uuid.UUID]:
    ids: set[uuid.UUID] = set()
    for node in _http_nodes(graph):
        sh = node["config"].get("secret_header")
        if isinstance(sh, dict) and sh.get("secret_id"):
            try:
                ids.add(uuid.UUID(str(sh["secret_id"])))
            except ValueError:
                continue
    return ids


async def store_graph(session: AsyncSession, secrets: DatabaseSecretStore, workflow: Workflow,
                      submitted: dict[str, Any], previous: dict[str, Any] | None) -> dict[str, Any]:
    """Return the graph to store. A secret header value is encrypted and replaced by a reference; a
    header submitted back without a value (`has_value`) keeps the previously stored secret."""
    graph = copy.deepcopy(submitted)
    old = {n.get("id"): n["config"].get("secret_header") for n in _http_nodes(previous or {})}
    for node in _http_nodes(graph):
        sh = node["config"].get("secret_header")
        if not isinstance(sh, dict) or not sh.get("name"):
            node["config"].pop("secret_header", None)
            continue
        name = str(sh["name"])[:64]
        value = sh.get("value")
        if isinstance(value, str) and value:
            secret = await secrets.put(session, workspace_id=workflow.workspace_id, purpose="workflow_http_header",
                                       value=value, hint=secret_hint(value))
            node["config"]["secret_header"] = {"name": name, "secret_id": str(secret.id), "hint": secret.hint}
            continue
        prior = old.get(node.get("id"))
        if sh.get("has_value") and isinstance(prior, dict) and prior.get("secret_id"):
            node["config"]["secret_header"] = {"name": name, "secret_id": prior["secret_id"],
                                               "hint": prior.get("hint")}
        else:
            node["config"]["secret_header"] = {"name": name}
    return graph


def public_graph(graph: dict[str, Any]) -> dict[str, Any]:
    """The graph as shown to the owner: secret references become `has_value` + hint."""
    out = copy.deepcopy(graph)
    for node in _http_nodes(out):
        sh = node["config"].get("secret_header")
        if isinstance(sh, dict):
            node["config"]["secret_header"] = {"name": sh.get("name"), "has_value": bool(sh.get("secret_id")),
                                               "hint": sh.get("hint")}
    return out


def export_document(workflow: Workflow) -> dict[str, Any]:
    graph = copy.deepcopy(workflow.graph)
    for node in _http_nodes(graph):
        sh = node["config"].get("secret_header")
        if isinstance(sh, dict):
            node["config"]["secret_header"] = {"name": sh.get("name")}  # secret values are never exported
    return {"format": EXPORT_FORMAT, "name": workflow.name, "description": workflow.description, "graph": graph}


async def sync_trigger(session: AsyncSession, secrets: DatabaseSecretStore, workflow: Workflow) -> None:
    """Derive trigger kind, next scheduled time and webhook token from the graph's trigger step."""
    config = trigger_config(workflow.graph)
    kind = config.get("kind") if config.get("kind") in ("manual", "schedule", "webhook") else "manual"
    workflow.trigger_kind = kind
    workflow.next_run_at = None
    if kind == "schedule" and workflow.enabled:
        try:
            workflow.next_run_at = next_run(config.get("schedule") or {}, utcnow())
        except (KeyError, ValueError, TypeError):
            workflow.next_run_at = None
    if kind == "webhook" and workflow.webhook_token_hash is None:
        await rotate_webhook(session, secrets, workflow)


async def rotate_webhook(session: AsyncSession, secrets: DatabaseSecretStore, workflow: Workflow) -> None:
    token = new_token(24)
    await secrets.delete(session, workflow.webhook_secret_id)
    secret = await secrets.put(session, workspace_id=workflow.workspace_id, purpose="workflow_webhook", value=token)
    workflow.webhook_secret_id, workflow.webhook_token_hash = secret.id, hash_token(token)


async def webhook_url(session: AsyncSession, secrets: DatabaseSecretStore, workflow: Workflow,
                      api_base_url: str) -> str | None:
    if workflow.trigger_kind != "webhook" or workflow.webhook_secret_id is None:
        return None
    token = await secrets.get(session, workflow.webhook_secret_id)
    return f"{api_base_url}/api/v1/hooks/workflows/{workflow.id}/{token}"
