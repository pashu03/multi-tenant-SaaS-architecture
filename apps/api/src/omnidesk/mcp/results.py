"""Normalisation of untrusted tool results: size-bounded, binary-stripped, schema-checked."""

from __future__ import annotations

import json
from typing import Any

from jsonschema import Draft202012Validator

_BINARY_TYPES = {"image", "audio"}


def _truncate_text(text: str, budget: int) -> tuple[str, bool]:
    encoded = text.encode("utf-8")
    if len(encoded) <= budget:
        return text, False
    return encoded[: max(budget, 0)].decode("utf-8", errors="ignore") + "\n…[truncated by OmniDesk]", True


def normalize_result(result: Any, max_bytes: int) -> dict[str, Any]:
    """Convert an SDK `CallToolResult` into bounded, JSON-safe data for storage and display."""
    dumped = result.model_dump(mode="json", exclude_none=True, by_alias=False)
    truncated = False
    budget = max_bytes
    content: list[dict[str, Any]] = []
    for block in dumped.get("content", [])[:100]:
        kind = block.get("type")
        if kind == "text":
            if budget <= 0:
                truncated = True
                continue
            text, cut = _truncate_text(str(block.get("text", "")), budget)
            truncated |= cut
            budget -= len(text.encode())
            content.append({"type": "text", "text": text})
        elif kind in _BINARY_TYPES:
            data = block.get("data") or ""
            content.append({"type": kind, "mime_type": block.get("mime_type"), "data_omitted": True,
                            "approx_bytes": len(data) * 3 // 4})
        elif kind == "resource":
            resource = dict(block.get("resource") or {})
            if "blob" in resource:
                resource["blob"] = None
                resource["data_omitted"] = True
            if isinstance(resource.get("text"), str):
                resource["text"], cut = _truncate_text(resource["text"], budget)
                truncated |= cut
                budget -= len(resource["text"].encode())
            content.append({"type": "resource", "resource": resource})
        elif kind == "resource_link":
            content.append({k: block.get(k) for k in ("type", "uri", "name", "title", "description", "mime_type")
                            if block.get(k) is not None})
        else:
            content.append({"type": str(kind)[:32], "unsupported": True})

    structured = dumped.get("structured_content")
    if structured is not None:
        encoded = json.dumps(structured, ensure_ascii=False)
        if len(encoded.encode()) > max(budget, 1024):
            structured = {"_truncated_preview": _truncate_text(encoded, 4096)[0]}
            truncated = True
    return {"is_error": bool(dumped.get("is_error", False)), "content": content,
            "structured_content": structured, "truncated": truncated}


def output_schema_errors(schema: dict[str, Any] | None, result: dict[str, Any]) -> list[str]:
    if not schema or result.get("is_error") or result.get("truncated"):
        return []
    structured = result.get("structured_content")
    if structured is None:
        return ["tool declares an output schema but returned no structured content"]
    validator = Draft202012Validator(schema)
    return [f"{'/'.join(map(str, e.absolute_path)) or '$'}: {e.message[:200]}"
            for e in list(validator.iter_errors(structured))[:10]]


def argument_errors(schema: dict[str, Any], arguments: dict[str, Any]) -> list[dict[str, Any]]:
    validator = Draft202012Validator(schema)
    return [{"loc": ["body", "arguments", *map(str, e.absolute_path)], "msg": e.message[:300]}
            for e in list(validator.iter_errors(arguments))[:20]]


def normalize_data(data: Any, max_bytes: int) -> dict[str, Any]:
    """Bound a native connector's JSON result into the same shape as a normalized MCP tool result."""
    text = json.dumps(data, ensure_ascii=False, indent=2, default=str)
    preview, truncated = _truncate_text(text, max_bytes)
    structured: Any = data
    if truncated:
        structured = {"_truncated_preview": _truncate_text(text, 4096)[0]}
    return {"is_error": False, "content": [{"type": "text", "text": preview}], "structured_content": structured,
            "truncated": truncated}
