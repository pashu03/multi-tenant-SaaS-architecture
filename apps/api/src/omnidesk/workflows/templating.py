"""`{{ path }}` templates and comparisons for workflow steps.

Deliberately not a programming language: a template can only *look up* a value by a dotted path in
the run context (trigger input, earlier step outputs, run info). Nothing is evaluated or executed, so
data coming from tools or webhooks can never inject code.
"""

from __future__ import annotations

import json
import re
from typing import Any

TEMPLATE_RE = re.compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_-]+)*)\s*\}\}")
_MISSING = object()


def lookup(context: dict[str, Any], path: str) -> Any:
    value: Any = context
    for part in path.split("."):
        if isinstance(value, dict):
            value = value.get(part, _MISSING)
        elif isinstance(value, list) and part.isdigit():
            index = int(part)
            value = value[index] if index < len(value) else _MISSING
        else:
            value = _MISSING
        if value is _MISSING:
            return None
    return value


def _as_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    return json.dumps(value, ensure_ascii=False, default=str)


def render(value: Any, context: dict[str, Any]) -> Any:
    """Resolve templates in strings, recursively through lists and objects."""
    if isinstance(value, str):
        whole = TEMPLATE_RE.fullmatch(value.strip())
        if whole:
            return lookup(context, whole.group(1))
        return TEMPLATE_RE.sub(lambda m: _as_text(lookup(context, m.group(1))), value)
    if isinstance(value, list):
        return [render(v, context) for v in value]
    if isinstance(value, dict):
        return {k: render(v, context) for k, v in value.items()}
    return value


def references(value: Any) -> set[str]:
    """Top-level step ids referenced as `steps.<id>…` anywhere in a config value."""
    found: set[str] = set()
    if isinstance(value, str):
        for m in TEMPLATE_RE.finditer(value):
            parts = m.group(1).split(".")
            if parts[0] == "steps" and len(parts) > 1:
                found.add(parts[1])
    elif isinstance(value, list):
        for v in value:
            found |= references(v)
    elif isinstance(value, dict):
        for v in value.values():
            found |= references(v)
    return found


def _number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return None
    return None


def _truthy(value: Any) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in ("true", "yes", "1", "on")
    return bool(value)


def _empty(value: Any) -> bool:
    return value is None or value == "" or value == [] or value == {}


def compare(left: Any, operator: str, right: Any) -> bool:
    if operator == "is_empty":
        return _empty(left)
    if operator == "is_not_empty":
        return not _empty(left)
    if operator == "is_true":
        return _truthy(left)
    if operator == "is_false":
        return not _truthy(left)
    if operator in ("greater_than", "less_than"):
        a, b = _number(left), _number(right)
        if a is None or b is None:
            return False
        return a > b if operator == "greater_than" else a < b
    if operator in ("contains", "not_contains"):
        if isinstance(left, list):
            hit = right in left or _as_text(right) in [_as_text(v) for v in left]
        else:
            hit = _as_text(right).lower() in _as_text(left).lower()
        return hit if operator == "contains" else not hit
    if operator in ("equals", "not_equals"):
        a, b = _number(left), _number(right)
        same = a == b if a is not None and b is not None else _as_text(left) == _as_text(right)
        return same if operator == "equals" else not same
    raise ValueError(f"unknown operator {operator}")


def coerce_arguments(arguments: dict[str, Any], schema: dict[str, Any]) -> dict[str, Any]:
    """Convert template-produced strings to the types the tool's schema expects, when unambiguous."""
    props = schema.get("properties") if isinstance(schema, dict) else None
    if not isinstance(props, dict):
        return arguments
    out = dict(arguments)
    for key, value in arguments.items():
        spec = props.get(key)
        if not isinstance(spec, dict) or not isinstance(value, str):
            continue
        kind = spec.get("type")
        text = value.strip()
        if kind == "integer" and re.fullmatch(r"-?\d+", text):
            out[key] = int(text)
        elif kind == "number" and _number(text) is not None:
            out[key] = float(text)
        elif kind == "boolean" and text.lower() in ("true", "false"):
            out[key] = text.lower() == "true"
        elif kind in ("array", "object") and text[:1] in "[{":
            try:
                parsed = json.loads(text)
            except ValueError:
                continue
            if isinstance(parsed, list if kind == "array" else dict):
                out[key] = parsed
        if value == "" and key not in (schema.get("required") or []):
            out.pop(key, None)  # an empty optional input means "not set"
    return out
