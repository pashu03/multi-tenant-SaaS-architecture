"""Protocol client for remote MCP servers, built on the official MCP Python SDK.

Every connection is short-lived and request-scoped: connect → negotiate → operate → close. This
keeps API and worker processes stateless (any replica can serve any request) and isolates tenants
completely, since sessions are never shared or pooled across workspaces.

All HTTP traffic goes through `GuardedTransport` (SSRF protection with DNS pinning), and every
operation runs under a hard deadline.
"""

from __future__ import annotations

import random
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any, TypeVar

import anyio
import httpx2
from mcp import Client, MCPError
from mcp.client.sse import sse_client
from mcp.client.streamable_http import streamable_http_client
from mcp.types import Implementation

from omnidesk import __version__
from omnidesk.core.net import EgressDenied, EgressPolicy, GuardedTransport

T = TypeVar("T")

MAX_LIST_PAGES = 20


@dataclass(frozen=True)
class Endpoint:
    url: str
    transport: str  # streamable_http | sse
    headers: dict[str, str] = field(default_factory=dict, repr=False)
    timeout_seconds: float = 30.0


class GatewayError(Exception):
    def __init__(self, code: str, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable


@dataclass(frozen=True)
class ProbeResult:
    protocol_version: str
    server_info: dict[str, Any] | None
    capabilities: dict[str, Any]
    instructions: str | None
    latency_ms: int


@dataclass(frozen=True)
class Discovery:
    probe: ProbeResult
    tools: list[dict[str, Any]]
    resources: list[dict[str, Any]]
    prompts: list[dict[str, Any]]


def _leaves(exc: BaseException) -> list[BaseException]:
    if isinstance(exc, BaseExceptionGroup):
        out: list[BaseException] = []
        for inner in exc.exceptions:
            out.extend(_leaves(inner))
        return out
    chain = [exc]
    cause = exc.__cause__ or exc.__context__
    depth = 0
    while cause is not None and depth < 5:
        chain.append(cause)
        cause = cause.__cause__ or cause.__context__
        depth += 1
    return chain


def classify(exc: BaseException) -> GatewayError:
    """Map transport/protocol failures to stable gateway error codes (no secrets in messages)."""
    if isinstance(exc, GatewayError):
        return exc
    leaves = _leaves(exc)
    for leaf in leaves:
        if isinstance(leaf, EgressDenied):
            return GatewayError("url_not_allowed", f"Destination blocked by egress policy: {leaf.reason}")
    for leaf in leaves:
        if isinstance(leaf, httpx2.HTTPStatusError):
            return _http_error(leaf.response.status_code)
    for leaf in leaves:
        if isinstance(leaf, (TimeoutError, httpx2.TimeoutException)):
            return GatewayError("timeout", "The MCP server did not respond in time.")
    for leaf in leaves:
        if isinstance(leaf, MCPError):
            text = str(leaf.error.message)[:300]
            lowered = text.lower()
            if "401" in lowered or "unauthorized" in lowered or "403" in lowered or "forbidden" in lowered:
                return GatewayError("auth_failed", "The MCP server rejected the credentials.")
            return GatewayError("protocol_error", f"MCP error {leaf.error.code}: {text}")
    for leaf in leaves:
        if isinstance(leaf, (httpx2.ConnectError, httpx2.NetworkError, httpx2.RemoteProtocolError, OSError)):
            return GatewayError("connection_failed", "Could not connect to the MCP server.", retryable=True)
    first = leaves[0] if leaves else exc
    return GatewayError("protocol_error", f"MCP communication failed ({type(first).__name__}).")


class McpClientFactory:
    """Opens SDK client sessions through the egress-guarded transport."""

    def __init__(self, policy: EgressPolicy) -> None:
        self.policy = policy

    def _http_client(self, headers: dict[str, str], timeout: float, statuses: list[int]) -> httpx2.AsyncClient:
        async def record(response: httpx2.Response) -> None:
            statuses.append(response.status_code)

        return httpx2.AsyncClient(
            headers=headers,
            timeout=httpx2.Timeout(timeout, read=timeout),
            transport=GuardedTransport(self.policy),
            follow_redirects=False,
            trust_env=False,
            limits=httpx2.Limits(max_connections=4, max_keepalive_connections=2),
            event_hooks={"response": [record]},
        )

    @asynccontextmanager
    async def open(self, endpoint: Endpoint) -> AsyncIterator[Client]:
        await self.policy.check_url(endpoint.url)  # early, friendly failure; transport re-checks per connection
        statuses: list[int] = []
        try:
            async with self._open(endpoint, statuses) as client:
                yield client
        except Exception as exc:
            # The SDK reports HTTP failures as a generic JSON-RPC error; recover the real HTTP status.
            failed = [code for code in statuses if code >= 400]
            if failed and not isinstance(exc, GatewayError):
                raise _http_error(failed[-1]) from exc
            raise

    @asynccontextmanager
    async def _open(self, endpoint: Endpoint, statuses: list[int]) -> AsyncIterator[Client]:
        info = Implementation(name="omnidesk-mcp-gateway", version=__version__)
        if endpoint.transport == "sse":
            def factory(headers: dict[str, str] | None = None, timeout: httpx2.Timeout | None = None,
                        auth: httpx2.Auth | None = None) -> httpx2.AsyncClient:
                return self._http_client({**endpoint.headers, **(headers or {})}, endpoint.timeout_seconds, statuses)

            transport = sse_client(endpoint.url, timeout=endpoint.timeout_seconds,
                                   sse_read_timeout=endpoint.timeout_seconds, httpx_client_factory=factory)
            async with Client(transport, mode="legacy", read_timeout_seconds=endpoint.timeout_seconds,
                              client_info=info, cache=None) as client:
                yield client
        else:
            async with self._http_client(endpoint.headers, endpoint.timeout_seconds, statuses) as http:
                transport = streamable_http_client(endpoint.url, http_client=http)
                async with Client(transport, mode="auto", read_timeout_seconds=endpoint.timeout_seconds,
                                  client_info=info, cache=None) as client:
                    yield client


def _http_error(status: int) -> GatewayError:
    if status in (401, 403):
        return GatewayError("auth_failed", f"The MCP server rejected the credentials (HTTP {status}).")
    if status == 404:
        return GatewayError("connection_failed", "MCP endpoint not found (HTTP 404). Check the URL.")
    if status == 429 or status >= 500:
        return GatewayError("connection_failed", f"The MCP server is unavailable (HTTP {status}).", retryable=True)
    return GatewayError("protocol_error", f"Unexpected HTTP {status} from the MCP server.")


def _dump(model: Any) -> dict[str, Any]:
    return model.model_dump(mode="json", exclude_none=True, by_alias=False)


def _probe_from(client: Client, started: float) -> ProbeResult:
    info = client.server_info
    return ProbeResult(
        protocol_version=client.protocol_version,
        server_info=_dump(info) if info is not None else None,
        capabilities=_dump(client.server_capabilities),
        instructions=client.instructions,
        latency_ms=int((time.perf_counter() - started) * 1000),
    )


class McpGatewayClient:
    def __init__(self, factory: McpClientFactory, *, max_tools: int = 500, retry_attempts: int = 3) -> None:
        self.factory = factory
        self.max_tools = max_tools
        self.retry_attempts = retry_attempts

    async def _retrying(self, op: Callable[[], Awaitable[T]]) -> T:
        """Retry read-only operations on transient failures (exponential backoff with full jitter)."""
        attempt = 0
        while True:
            attempt += 1
            try:
                return await op()
            except Exception as exc:
                err = classify(exc)
                if not err.retryable or attempt >= self.retry_attempts:
                    raise err from exc
                await anyio.sleep(random.uniform(0, 0.25 * (2 ** (attempt - 1))))  # noqa: S311

    async def probe(self, endpoint: Endpoint) -> ProbeResult:
        async def op() -> ProbeResult:
            started = time.perf_counter()
            with anyio.fail_after(endpoint.timeout_seconds):
                async with self.factory.open(endpoint) as client:
                    return _probe_from(client, started)
        return await self._retrying(op)

    async def discover(self, endpoint: Endpoint, enabled: dict[str, bool]) -> Discovery:
        async def op() -> Discovery:
            started = time.perf_counter()
            with anyio.fail_after(endpoint.timeout_seconds * 2):
                async with self.factory.open(endpoint) as client:
                    probe = _probe_from(client, started)
                    caps = client.server_capabilities
                    tools: list[dict[str, Any]] = []
                    resources: list[dict[str, Any]] = []
                    prompts: list[dict[str, Any]] = []
                    if caps.tools is not None and enabled.get("tools", True):
                        cursor: str | None = None
                        for _ in range(MAX_LIST_PAGES):
                            page = await client.list_tools(cursor=cursor)
                            tools.extend(_dump(t) for t in page.tools)
                            cursor = page.next_cursor
                            if not cursor or len(tools) >= self.max_tools:
                                break
                    if caps.resources is not None and enabled.get("resources", True):
                        cursor = None
                        for _ in range(MAX_LIST_PAGES):
                            rpage = await client.list_resources(cursor=cursor)
                            resources.extend(_dump(r) for r in rpage.resources)
                            cursor = rpage.next_cursor
                            if not cursor or len(resources) >= 1000:
                                break
                    if caps.prompts is not None and enabled.get("prompts", True):
                        cursor = None
                        for _ in range(MAX_LIST_PAGES):
                            ppage = await client.list_prompts(cursor=cursor)
                            prompts.extend(_dump(p) for p in ppage.prompts)
                            cursor = ppage.next_cursor
                            if not cursor or len(prompts) >= 1000:
                                break
                    return Discovery(probe, tools[: self.max_tools], resources[:1000], prompts[:1000])
        return await self._retrying(op)

    async def call_tool(self, endpoint: Endpoint, name: str, arguments: dict[str, Any], *,
                        retry_safe: bool) -> Any:
        """Call a tool. Retries only when the tool is declared read-only/idempotent (no duplicate side effects)."""
        async def op() -> Any:
            with anyio.fail_after(endpoint.timeout_seconds):
                async with self.factory.open(endpoint) as client:
                    return await client.call_tool(name, arguments, read_timeout_seconds=endpoint.timeout_seconds)
        if retry_safe:
            return await self._retrying(op)
        try:
            return await op()
        except Exception as exc:
            raise classify(exc) from exc
