"""Workflow graph structure and validation.

`validate_graph` never raises: it returns a list of human-readable issues (each tied to a node and
field when possible). A workflow with issues can be saved as a draft but can't be enabled or run.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any
from zoneinfo import available_timezones

NODE_ID_RE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
MAX_NODES = 50
NODE_TYPES = ("trigger", "tool", "ai", "condition", "filter", "transform", "http", "delay", "approval", "notify",
              "output")
OPERATORS = ("equals", "not_equals", "contains", "not_contains", "greater_than", "less_than", "is_empty",
             "is_not_empty", "is_true", "is_false")
HTTP_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")
MAX_TEXT = 20_000
_TIMEZONES = available_timezones() | {"UTC"}


@dataclass(frozen=True)
class Issue:
    message: str
    node_id: str | None = None
    field: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {"node_id": self.node_id, "field": self.field, "message": self.message}


@dataclass
class Node:
    id: str
    type: str
    config: dict[str, Any]
    label: str = ""
    retry_attempts: int = 1
    retry_backoff: int = 10


@dataclass
class Edge:
    source: str
    target: str
    handle: str | None


@dataclass
class Graph:
    nodes: dict[str, Node] = field(default_factory=dict)
    edges: list[Edge] = field(default_factory=list)

    def incoming(self, node_id: str) -> list[Edge]:
        return [e for e in self.edges if e.target == node_id]

    def outgoing(self, node_id: str) -> list[Edge]:
        return [e for e in self.edges if e.source == node_id]

    def topological(self) -> list[str]:
        """Node ids in a stable topological order (assumes the graph is acyclic)."""
        order: list[str] = []
        indegree = {nid: 0 for nid in self.nodes}
        for e in self.edges:
            if e.target in indegree:
                indegree[e.target] += 1
        ready = sorted(nid for nid, d in indegree.items() if d == 0)
        while ready:
            nid = ready.pop(0)
            order.append(nid)
            for e in self.outgoing(nid):
                indegree[e.target] -= 1
                if indegree[e.target] == 0:
                    ready.append(e.target)
                    ready.sort()
        return order


def empty_graph() -> dict[str, Any]:
    return {"nodes": [{"id": "trigger", "type": "trigger", "position": {"x": 0, "y": 0}, "label": "Run manually",
                       "config": {"kind": "manual"}}], "edges": []}


def parse_graph(raw: Any) -> tuple[Graph, list[Issue]]:
    """Parse the stored/submitted JSON into a Graph, collecting structural issues."""
    issues: list[Issue] = []
    graph = Graph()
    if (not isinstance(raw, dict) or not isinstance(raw.get("nodes"), list)
            or not isinstance(raw.get("edges", []), list)):
        return graph, [Issue("The workflow must have a list of nodes and a list of edges.")]
    if len(raw["nodes"]) > MAX_NODES:
        issues.append(Issue(f"A workflow can have at most {MAX_NODES} steps."))
    for item in raw["nodes"][: MAX_NODES + 1]:
        if not isinstance(item, dict):
            issues.append(Issue("Every node must be an object."))
            continue
        nid, ntype = item.get("id"), item.get("type")
        if not isinstance(nid, str) or not NODE_ID_RE.match(nid):
            issues.append(Issue(f"Invalid step id {nid!r}: use lowercase letters, digits and _ (max 40).", None, "id"))
            continue
        if nid in graph.nodes:
            issues.append(Issue(f"Duplicate step id {nid!r}.", nid, "id"))
            continue
        if ntype not in NODE_TYPES:
            issues.append(Issue(f"Unknown step type {ntype!r}.", nid, "type"))
            continue
        config = item.get("config") if isinstance(item.get("config"), dict) else {}
        label = item.get("label") if isinstance(item.get("label"), str) else ""
        retry = item.get("retry") if isinstance(item.get("retry"), dict) else {}
        node = Node(id=nid, type=ntype, config=config, label=label[:80])
        attempts, backoff = retry.get("max_attempts", 1), retry.get("backoff_seconds", 10)
        if retry and (not isinstance(attempts, int) or not 1 <= attempts <= 5):
            issues.append(Issue("Retry attempts must be between 1 and 5.", nid, "retry.max_attempts"))
        elif retry and (not isinstance(backoff, int) or not 1 <= backoff <= 3600):
            issues.append(Issue("Retry backoff must be between 1 and 3600 seconds.", nid, "retry.backoff_seconds"))
        else:
            node.retry_attempts, node.retry_backoff = int(attempts), int(backoff)
        graph.nodes[nid] = node
    for item in raw.get("edges", []):
        if not isinstance(item, dict):
            issues.append(Issue("Every connection must be an object."))
            continue
        source, target = item.get("source"), item.get("target")
        handle = item.get("source_handle")
        if source not in graph.nodes or target not in graph.nodes:
            issues.append(Issue(f"A connection points to a missing step ({source} → {target})."))
            continue
        if source == target:
            issues.append(Issue("A step can't connect to itself.", source))
            continue
        if any(e.source == source and e.target == target and e.handle == handle for e in graph.edges):
            continue  # ignore exact duplicates
        graph.edges.append(Edge(source, target, handle if isinstance(handle, str) else None))
    return graph, issues


def _require_text(issues: list[Issue], node: Node, key: str, label: str, *, required: bool = True,
                  max_len: int = MAX_TEXT) -> None:
    value = node.config.get(key)
    if value is None or value == "":
        if required:
            issues.append(Issue(f"{label} is required.", node.id, f"config.{key}"))
        return
    if not isinstance(value, str):
        issues.append(Issue(f"{label} must be text.", node.id, f"config.{key}"))
    elif len(value) > max_len:
        issues.append(Issue(f"{label} is too long (max {max_len} characters).", node.id, f"config.{key}"))


def _validate_trigger(node: Node, issues: list[Issue]) -> None:
    kind = node.config.get("kind")
    if kind not in ("manual", "schedule", "webhook"):
        issues.append(Issue("Choose how the workflow starts: manual, schedule or webhook.", node.id, "config.kind"))
        return
    if kind != "schedule":
        return
    schedule = node.config.get("schedule")
    if not isinstance(schedule, dict):
        issues.append(Issue("Set a schedule.", node.id, "config.schedule"))
        return
    mode = schedule.get("mode")
    if mode == "interval":
        every = schedule.get("every_minutes")
        if not isinstance(every, int) or not 5 <= every <= 10080:
            issues.append(Issue("Repeat every 5 to 10080 minutes.", node.id, "config.schedule.every_minutes"))
    elif mode == "daily":
        if not isinstance(schedule.get("time"), str) or not TIME_RE.match(schedule["time"]):
            issues.append(Issue("Set a time like 09:00.", node.id, "config.schedule.time"))
        weekdays = schedule.get("weekdays", [])
        if not isinstance(weekdays, list) or any(not isinstance(d, int) or not 0 <= d <= 6 for d in weekdays):
            issues.append(Issue("Weekdays must be numbers 0 (Monday) to 6 (Sunday).", node.id,
                                "config.schedule.weekdays"))
        tz = schedule.get("timezone", "UTC")
        if tz not in _TIMEZONES:
            issues.append(Issue(f"Unknown time zone {tz!r}.", node.id, "config.schedule.timezone"))
    else:
        issues.append(Issue("Schedule mode must be interval or daily.", node.id, "config.schedule.mode"))


def _validate_comparison(node: Node, issues: list[Issue]) -> None:
    if node.config.get("operator") not in OPERATORS:
        issues.append(Issue("Choose a comparison.", node.id, "config.operator"))
    _require_text(issues, node, "left", "The value to check", max_len=2000)
    if node.config.get("operator") not in ("is_empty", "is_not_empty", "is_true", "is_false"):
        right = node.config.get("right")
        if right is not None and not isinstance(right, (str, int, float, bool)):
            issues.append(Issue("The value to compare with must be text or a number.", node.id, "config.right"))


def _validate_node(node: Node, issues: list[Issue], tool_keys: set[str] | None) -> None:
    c = node.config
    if node.type == "trigger":
        _validate_trigger(node, issues)
    elif node.type == "tool":
        key = c.get("tool_key")
        if not isinstance(key, str) or not key:
            issues.append(Issue("Choose an action.", node.id, "config.tool_key"))
        elif tool_keys is not None and key not in tool_keys:
            issues.append(Issue(f"The action {key} isn't available to you. Connect the app or enable the tool.",
                                node.id, "config.tool_key"))
        if "arguments" in c and not isinstance(c["arguments"], dict):
            issues.append(Issue("Action inputs must be an object.", node.id, "config.arguments"))
        if "require_approval" in c and not isinstance(c["require_approval"], bool):
            issues.append(Issue("Require approval must be true or false.", node.id, "config.require_approval"))
    elif node.type == "ai":
        _require_text(issues, node, "prompt", "Prompt")
        _require_text(issues, node, "system", "Instructions", required=False)
        if c.get("output", "text") not in ("text", "json"):
            issues.append(Issue("AI output must be text or json.", node.id, "config.output"))
    elif node.type in ("condition", "filter"):
        _validate_comparison(node, issues)
    elif node.type == "transform":
        fields = c.get("fields")
        if not isinstance(fields, list) or not 1 <= len(fields) <= 30:
            issues.append(Issue("Add 1 to 30 fields.", node.id, "config.fields"))
        else:
            seen: set[str] = set()
            for i, f in enumerate(fields):
                key = f.get("key") if isinstance(f, dict) else None
                if not isinstance(key, str) or not re.match(r"^[A-Za-z_][A-Za-z0-9_]{0,39}$", key) or key in seen:
                    issues.append(Issue("Field names must be unique words (letters, digits, _).", node.id,
                                        f"config.fields.{i}.key"))
                else:
                    seen.add(key)
    elif node.type == "http":
        if c.get("method", "GET") not in HTTP_METHODS:
            issues.append(Issue("Method must be GET, POST, PUT, PATCH or DELETE.", node.id, "config.method"))
        _require_text(issues, node, "url", "URL", max_len=2048)
        if "headers" in c and (not isinstance(c["headers"], dict)
                               or any(not isinstance(v, str) for v in c["headers"].values())):
            issues.append(Issue("Headers must be name → text pairs.", node.id, "config.headers"))
        _require_text(issues, node, "body", "Body", required=False, max_len=100_000)
        timeout = c.get("timeout_seconds", 20)
        if not isinstance(timeout, int) or not 1 <= timeout <= 60:
            issues.append(Issue("Timeout must be 1 to 60 seconds.", node.id, "config.timeout_seconds"))
        secret = c.get("secret_header")
        if secret is not None and (not isinstance(secret, dict) or not isinstance(secret.get("name"), str)
                                   or not secret.get("name")):
            issues.append(Issue("The secret header needs a name.", node.id, "config.secret_header.name"))
    elif node.type == "delay":
        seconds = c.get("seconds")
        if not isinstance(seconds, int) or not 1 <= seconds <= 604_800:
            issues.append(Issue("Wait between 1 second and 7 days.", node.id, "config.seconds"))
    elif node.type == "approval":
        _require_text(issues, node, "message", "Message", max_len=2000)
    elif node.type == "notify":
        _require_text(issues, node, "subject", "Subject", max_len=200)
        _require_text(issues, node, "body", "Message")
    elif node.type == "output":
        if "value" not in c:
            issues.append(Issue("Set the result value.", node.id, "config.value"))


def validate_graph(raw: Any, *, tool_keys: set[str] | None = None) -> tuple[Graph, list[Issue]]:
    graph, issues = parse_graph(raw)
    triggers = [n for n in graph.nodes.values() if n.type == "trigger"]
    if len(triggers) != 1 or "trigger" not in graph.nodes or graph.nodes["trigger"].type != "trigger":
        issues.append(Issue("A workflow needs exactly one trigger step, with the id 'trigger'."))
    for node in graph.nodes.values():
        _validate_node(node, issues, tool_keys)
        handles = [e.handle for e in graph.outgoing(node.id)]
        if node.type == "condition":
            if any(h not in ("true", "false") for h in handles):
                issues.append(Issue("Connect a condition from its 'true' or 'false' output.", node.id))
        elif any(h is not None for h in handles):
            issues.append(Issue("Only conditions have true/false outputs.", node.id))
        if node.type != "trigger" and not graph.incoming(node.id):
            issues.append(Issue("This step isn't connected to anything before it.", node.id))
        if node.type == "trigger" and graph.incoming(node.id):
            issues.append(Issue("Nothing can connect into the trigger.", node.id))
    if len(graph.topological()) != len(graph.nodes):
        issues.append(Issue("The workflow has a loop: a step leads back to an earlier step."))
    elif "trigger" in graph.nodes:
        reachable, frontier = {"trigger"}, ["trigger"]
        while frontier:
            for e in graph.outgoing(frontier.pop()):
                if e.target not in reachable:
                    reachable.add(e.target)
                    frontier.append(e.target)
        for nid in graph.nodes:
            if nid not in reachable and graph.incoming(nid):
                issues.append(Issue("This step can't be reached from the trigger.", nid))
    if len(graph.nodes) <= 1 and not issues:
        issues.append(Issue("Add at least one step after the trigger."))
    return graph, issues


def trigger_config(raw: Any) -> dict[str, Any]:
    for item in (raw or {}).get("nodes", []) if isinstance(raw, dict) else []:
        if isinstance(item, dict) and item.get("type") == "trigger" and isinstance(item.get("config"), dict):
            return item["config"]
    return {"kind": "manual"}
