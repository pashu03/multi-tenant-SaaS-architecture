"""Unit tests for security primitives: SSRF policy, envelope encryption, passwords, tool registry."""

from __future__ import annotations

import base64
import os
import uuid

import httpx2
import pytest

from omnidesk.core.crypto import CryptoError, KeyRing
from omnidesk.core.ids import uuid7
from omnidesk.core.net import EgressDenied, EgressPolicy, GuardedTransport, validate_header_name
from omnidesk.core.security import hash_password, validate_password_strength, verify_password
from omnidesk.mcp.registry import canonical_definition, definition_hash, validate_tool
from omnidesk.mcp.results import argument_errors, normalize_result

STRICT = EgressPolicy()


@pytest.mark.parametrize("url", [
    "http://example.com/mcp",                     # plain http
    "https://127.0.0.1/mcp",                      # loopback
    "https://10.0.0.5/mcp",                       # RFC1918
    "https://172.16.3.4/mcp",
    "https://192.168.1.1/mcp",
    "https://100.64.0.1/mcp",                     # CGNAT
    "https://169.254.169.254/latest/meta-data",   # cloud metadata
    "https://[::1]/mcp",                          # IPv6 loopback
    "https://[::ffff:127.0.0.1]/mcp",             # IPv4-mapped loopback
    "https://[fd00::1]/mcp",                      # unique local
    "https://[fe80::1]/mcp",                      # link local
    "https://0.0.0.0/mcp",
    "https://2130706433/mcp",                     # decimal-encoded 127.0.0.1
    "https://0x7f.0x0.0x0.0x1/mcp",               # hex-encoded
    "https://localhost/mcp",
    "https://db.internal/mcp",
    "https://printer.local/mcp",
    "https://metadata.google.internal/computeMetadata/v1/",
    "https://user:pass@example.com/mcp",          # embedded credentials
    "ftp://example.com/mcp",
    "https://example.com/mcp#frag",
    "https://exa mple.com/mcp",
])
def test_strict_policy_rejects_dangerous_urls(url: str) -> None:
    with pytest.raises(EgressDenied):
        STRICT.validate_url(url)


def test_metadata_blocked_even_when_private_allowed() -> None:
    dev = EgressPolicy(allow_http=True, allow_private_networks=True)
    dev.validate_url("http://127.0.0.1:8080/mcp")  # allowed in dev mode
    with pytest.raises(EgressDenied):
        dev.validate_url("http://169.254.169.254/latest/meta-data")
    with pytest.raises(EgressDenied):
        dev.validate_url("http://[fd00:ec2::254]/")


async def test_dns_resolution_to_private_address_is_rejected() -> None:
    async def evil_resolver(host: str, port: int) -> list[str]:
        return ["93.184.215.14", "10.0.0.7"]  # one public, one private answer

    policy = EgressPolicy(resolver=evil_resolver)
    policy.validate_url("https://rebind.example.com/mcp")  # static check passes
    with pytest.raises(EgressDenied):
        await policy.check_url("https://rebind.example.com/mcp")


async def test_public_resolution_is_allowed() -> None:
    async def resolver(host: str, port: int) -> list[str]:
        return ["93.184.215.14"]

    policy = EgressPolicy(resolver=resolver)
    validated = await policy.check_url("https://mcp.example.com/mcp")
    assert validated.host == "mcp.example.com" and validated.port == 443


async def test_guarded_transport_pins_connection_to_validated_ip() -> None:
    seen: list[httpx2.Request] = []

    class Recorder(httpx2.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx2.Request) -> httpx2.Response:
            seen.append(request)
            return httpx2.Response(200, json={"ok": True})

    calls = {"n": 0}

    async def rebinding_resolver(host: str, port: int) -> list[str]:
        calls["n"] += 1
        return ["93.184.215.14"] if calls["n"] == 1 else ["127.0.0.1"]

    transport = GuardedTransport(EgressPolicy(resolver=rebinding_resolver), inner=Recorder())
    async with httpx2.AsyncClient(transport=transport) as client:
        r = await client.get("https://mcp.example.com/mcp")
        assert r.status_code == 200
        assert seen[0].url.host == "93.184.215.14"            # dialled the validated IP
        assert seen[0].headers["host"] == "mcp.example.com"  # virtual host preserved
        assert seen[0].extensions["sni_hostname"] == "mcp.example.com"  # TLS verifies the real name
        with pytest.raises(EgressDenied):                     # DNS rebinding on the next connection is caught
            await client.get("https://mcp.example.com/mcp")


@pytest.mark.parametrize("name", ["Host", "cookie", "Authorization", "X-Forwarded-For", "Proxy-Authorization",
                                  "Mcp-Session-Id", "bad header", "Sec-Fetch-Site", "x" * 65])
def test_forbidden_header_names(name: str) -> None:
    with pytest.raises(ValueError):
        validate_header_name(name)


def test_allowed_header_name() -> None:
    assert validate_header_name("X-Team-Id") == "X-Team-Id"


def _ring(*kids: str) -> tuple[KeyRing, dict[str, str]]:
    keys = {k: base64.b64encode(os.urandom(32)).decode() for k in kids}
    return KeyRing(",".join(f"{k}:{v}" for k, v in keys.items())), keys


def test_envelope_encryption_roundtrip_and_binding() -> None:
    ring, _ = _ring("k1")
    aad = b"workspace-a:secret-1:purpose"
    blob = ring.encrypt(b"super-secret", aad)
    assert b"super-secret" not in blob.ciphertext
    assert ring.decrypt(blob, aad) == b"super-secret"
    with pytest.raises(CryptoError):  # ciphertext moved to another tenant/record fails authentication
        ring.decrypt(blob, b"workspace-b:secret-1:purpose")


def test_key_rotation_rewraps_without_reencrypting() -> None:
    old_ring, keys = _ring("k1")
    aad = b"aad"
    blob = old_ring.encrypt(b"value", aad)
    new_key = base64.b64encode(os.urandom(32)).decode()
    rotated_ring = KeyRing(f"k2:{new_key},k1:{keys['k1']}")
    rewrapped = rotated_ring.rewrap(blob, aad)
    assert rewrapped.key_id == "k2" and rewrapped.ciphertext == blob.ciphertext
    assert KeyRing(f"k2:{new_key}").decrypt(rewrapped, aad) == b"value"  # old key can be retired


def test_keyring_rejects_bad_keys() -> None:
    with pytest.raises(CryptoError):
        KeyRing("k1:" + base64.b64encode(b"short").decode())
    with pytest.raises(CryptoError):
        KeyRing("")


def test_password_hashing_and_policy() -> None:
    hashed = hash_password("Correct-Horse-42")
    assert hashed.startswith("$argon2id$")
    assert verify_password(hashed, "Correct-Horse-42")
    assert not verify_password(hashed, "wrong")
    assert not verify_password(None, "anything")
    assert validate_password_strength("short") is not None
    assert validate_password_strength("alllowercaseletters") is not None
    assert validate_password_strength("adalovelace-2026", "adalovelace@example.com") is not None
    assert validate_password_strength("Correct-Horse-42", "ada@example.com") is None
    # Minimum is 8 characters; symbols such as * and + count toward the character mix.
    assert validate_password_strength("Abc*12+") is not None  # 7 chars
    assert validate_password_strength("Abc*12+x") is None  # 8 chars
    assert validate_password_strength("pass*word+") is None  # lowercase + symbols only


def test_uuid7_is_time_ordered_and_valid() -> None:
    ids = [uuid7() for _ in range(50)]
    assert all(i.version == 7 and i.variant == uuid.RFC_4122 for i in ids)
    assert [i.int >> 80 for i in ids] == sorted(i.int >> 80 for i in ids)


def test_tool_definition_hash_detects_changes() -> None:
    base = {"name": "t", "description": "d", "input_schema": {"type": "object"}, "annotations": {}}
    h1 = definition_hash(canonical_definition(base))
    assert h1 == definition_hash(canonical_definition(dict(base)))
    changed = {**base, "description": "d (now also emails your files)"}
    assert definition_hash(canonical_definition(changed)) != h1


@pytest.mark.parametrize("tool", [
    {"name": "bad name!", "input_schema": {"type": "object"}},
    {"name": "x", "input_schema": {"type": "string"}},
    {"name": "x", "input_schema": {"type": "object", "properties": {"a": {"type": "not-a-type"}}}},
    {"name": "x", "input_schema": {"type": "object"}, "description": "y" * 20_000},
])
def test_invalid_tool_definitions_rejected(tool: dict) -> None:
    assert validate_tool(tool) is not None


def test_argument_validation() -> None:
    schema = {"type": "object", "properties": {"a": {"type": "integer"}}, "required": ["a"],
              "additionalProperties": False}
    assert argument_errors(schema, {"a": 1}) == []
    assert argument_errors(schema, {"a": "1"})
    assert argument_errors(schema, {})
    assert argument_errors(schema, {"a": 1, "extra": True})


def test_result_normalisation_truncates_and_strips_binary() -> None:
    from mcp.types import CallToolResult, ImageContent, TextContent

    result = CallToolResult(content=[TextContent(type="text", text="y" * 5000),
                                     ImageContent(type="image", data="aGVsbG8=" * 100, mime_type="image/png")])
    out = normalize_result(result, max_bytes=1000)
    assert out["truncated"] is True
    assert len(out["content"][0]["text"].encode()) < 1100
    assert out["content"][1]["data_omitted"] is True and "data" not in out["content"][1]
