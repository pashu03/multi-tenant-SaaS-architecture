"""Outbound network egress policy (SSRF protection) for user-supplied URLs.

Defence layers for every outbound request to a user-configured endpoint (MCP servers, later
webhooks/HTTP nodes):

1. **URL validation**: scheme allow-list, no embedded credentials, sane host/port, no internal
   hostnames.
2. **DNS validation**: every A/AAAA answer must be a public address. A single private answer
   rejects the host, which defeats "mixed answer" tricks.
3. **Connection pinning**: `GuardedTransport` resolves and validates at connect time, then dials the
   validated IP directly while keeping the original Host header and TLS SNI and certificate
   verification. A DNS-rebinding race between check and connect is therefore impossible.
4. **Redirects**: every hop goes back through the transport, so redirect targets get the same
   checks. The MCP SDK additionally refuses cross-origin redirects.

Cloud metadata endpoints are blocked even when private networks are allowed for development.
"""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from urllib.parse import urlsplit

import httpx2

IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address
Resolver = Callable[[str, int], Awaitable[list[str]]]

# Always blocked, regardless of development flags.
METADATA_IPS = frozenset(
    ipaddress.ip_address(ip)
    for ip in ("169.254.169.254", "169.254.170.2", "100.100.100.200", "fd00:ec2::254", "192.0.0.192")
)
METADATA_HOSTNAMES = frozenset({"metadata.google.internal", "metadata", "instance-data", "metadata.azure.com"})
INTERNAL_SUFFIXES = (".localhost", ".local", ".internal", ".localdomain", ".home.arpa", ".lan", ".intranet", ".corp")


class EgressDenied(Exception):
    """The destination is not allowed by the egress policy."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


async def system_resolver(host: str, port: int) -> list[str]:
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(str(info[4][0]) for info in infos))


def _is_public(ip: IPAddress) -> bool:
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return _is_public(ip.ipv4_mapped)
        if ip.sixtofour is not None and not _is_public(ip.sixtofour):
            return False
        if ip.teredo is not None:
            return False
        if ip in ipaddress.ip_network("64:ff9b::/96"):  # NAT64 can reach embedded IPv4 targets
            return _is_public(ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF))
    return bool(ip.is_global) and not ip.is_multicast and not ip.is_reserved


@dataclass(frozen=True)
class ValidatedUrl:
    url: str
    scheme: str
    host: str
    port: int
    host_is_ip: bool


@dataclass
class EgressPolicy:
    allow_http: bool = False
    allow_private_networks: bool = False
    allowed_ports: frozenset[int] | None = None  # None = any port 1-65535
    resolver: Resolver = field(default=system_resolver)

    # -- static checks ---------------------------------------------------
    def validate_url(self, raw: str) -> ValidatedUrl:
        if not isinstance(raw, str) or len(raw) > 2048:
            raise EgressDenied("URL is missing or too long")
        if any(ch.isspace() for ch in raw) or any(ord(ch) < 0x20 for ch in raw):
            raise EgressDenied("URL contains whitespace or control characters")
        try:
            parts = urlsplit(raw)
            port = parts.port
        except ValueError as exc:
            raise EgressDenied(f"URL is malformed: {exc}") from exc
        scheme = parts.scheme.lower()
        allowed_schemes = {"https", "http"} if self.allow_http else {"https"}
        if scheme not in allowed_schemes:
            raise EgressDenied("only https:// URLs are allowed" if not self.allow_http else "unsupported URL scheme")
        if parts.username is not None or parts.password is not None or "@" in parts.netloc:
            raise EgressDenied("URLs must not contain embedded credentials")
        host = (parts.hostname or "").rstrip(".").lower()
        if not host:
            raise EgressDenied("URL has no host")
        if port is None:
            port = 443 if scheme == "https" else 80
        if not 1 <= port <= 65535 or (self.allowed_ports is not None and port not in self.allowed_ports):
            raise EgressDenied(f"port {port} is not allowed")
        if parts.fragment:
            raise EgressDenied("URL must not contain a fragment")

        host_is_ip = False
        try:
            ip = ipaddress.ip_address(host)
            host_is_ip = True
            self.check_ip(ip)
        except ValueError:
            self._check_hostname(host)
        return ValidatedUrl(url=raw, scheme=scheme, host=host, port=port, host_is_ip=host_is_ip)

    def _check_hostname(self, host: str) -> None:
        if host in METADATA_HOSTNAMES:
            raise EgressDenied("cloud metadata endpoints are never allowed")
        if len(host) > 253 or not all(0 < len(label) <= 63 for label in host.split(".")):
            raise EgressDenied("invalid hostname")
        # Numeric-looking hosts ("2130706433", "0x7f.1") are parsed as IPs by some resolvers.
        if all(label.isdigit() or label.lower().startswith("0x") for label in host.split(".")):
            raise EgressDenied("numeric hostnames are not allowed; use a dotted-quad IP or a DNS name")
        if not self.allow_private_networks and (host == "localhost" or host.endswith(INTERNAL_SUFFIXES)):
            raise EgressDenied("internal hostnames are not allowed")

    def check_ip(self, ip: IPAddress) -> None:
        if ip in METADATA_IPS or (isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped in METADATA_IPS):
            raise EgressDenied("cloud metadata endpoints are never allowed")
        if ip.is_unspecified or ip.is_multicast:
            raise EgressDenied("address is not routable")
        if not self.allow_private_networks and not _is_public(ip):
            raise EgressDenied("private, loopback and link-local addresses are not allowed")

    # -- dynamic checks --------------------------------------------------
    async def resolve(self, host: str, port: int) -> str:
        """Resolve `host` and return one validated IP; reject if any answer is disallowed."""
        try:
            ip = ipaddress.ip_address(host)
        except ValueError:
            pass
        else:
            self.check_ip(ip)
            return str(ip)
        self._check_hostname(host)
        try:
            answers = await asyncio.wait_for(self.resolver(host, port), timeout=5)
        except (OSError, TimeoutError) as exc:
            raise EgressDenied(f"could not resolve host {host!r}") from exc
        if not answers:
            raise EgressDenied(f"host {host!r} did not resolve")
        for answer in answers:
            self.check_ip(ipaddress.ip_address(answer.split("%", 1)[0]))
        return answers[0]

    async def check_url(self, raw: str) -> ValidatedUrl:
        validated = self.validate_url(raw)
        await self.resolve(validated.host, validated.port)
        return validated


class GuardedTransport(httpx2.AsyncBaseTransport):
    """httpx2 transport that validates and pins every connection to a policy-approved IP."""

    def __init__(self, policy: EgressPolicy, inner: httpx2.AsyncBaseTransport | None = None) -> None:
        self._policy = policy
        self._inner = inner or httpx2.AsyncHTTPTransport(trust_env=False, retries=0)

    async def handle_async_request(self, request: httpx2.Request) -> httpx2.Response:
        scheme = request.url.scheme
        if scheme not in ("https", "http") or (scheme == "http" and not self._policy.allow_http):
            raise EgressDenied("only https:// URLs are allowed")
        host = request.url.host
        port = request.url.port or (443 if scheme == "https" else 80)
        if self._policy.allowed_ports is not None and port not in self._policy.allowed_ports:
            raise EgressDenied(f"port {port} is not allowed")
        ip = await self._policy.resolve(host, port)
        if ip != host:
            extensions = dict(request.extensions)
            if scheme == "https":
                extensions["sni_hostname"] = host
            request.url = request.url.copy_with(host=ip)
            request.extensions = extensions
        return await self._inner.handle_async_request(request)

    async def aclose(self) -> None:
        await self._inner.aclose()


FORBIDDEN_HEADER_NAMES = frozenset({
    "host", "cookie", "set-cookie", "authorization", "proxy-authorization", "content-length",
    "transfer-encoding", "connection", "keep-alive", "upgrade", "te", "trailer", "expect",
    "mcp-session-id", "mcp-protocol-version", "last-event-id", "origin", "referer",
})
FORBIDDEN_HEADER_PREFIXES = ("proxy-", "x-forwarded-", "x-real-ip", "forwarded", "sec-", ":")


def validate_header_name(name: str) -> str:
    """Return the normalised header name or raise ValueError if it may not be user-configured."""
    if not isinstance(name, str) or not 1 <= len(name) <= 64:
        raise ValueError("header names must be 1-64 characters")
    if not all(ch.isalnum() or ch == "-" for ch in name):
        raise ValueError("header names may contain only letters, digits and '-'")
    lower = name.lower()
    if lower in FORBIDDEN_HEADER_NAMES or lower.startswith(FORBIDDEN_HEADER_PREFIXES):
        raise ValueError(f"header {name!r} cannot be configured")
    return name


def validate_header_value(value: str) -> str:
    if not isinstance(value, str) or len(value) > 4096:
        raise ValueError("header values must be strings of at most 4096 characters")
    if any(ch in value for ch in "\r\n\x00"):
        raise ValueError("header values must not contain CR, LF or NUL")
    return value
