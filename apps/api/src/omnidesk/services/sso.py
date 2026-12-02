"""Enterprise single sign-on (OpenID Connect) with DNS-verified email domains.

Security model:
* A workspace must prove control of an email domain with a DNS TXT record before SSO can apply to it, and
  a verified domain belongs to exactly one workspace. Without that proof, any workspace could configure an
  identity provider that asserts someone else's address and take over their account.
* SSO only signs in people whose email domain is verified by the connection's own workspace.
* ID tokens are validated (signature via the provider's JWKS, issuer, audience, expiry, nonce); all
  provider URLs are fetched through the SSRF egress policy.
* "Enforce SSO" blocks password and social sign-in for that domain, except for the workspace's owners
  (break-glass access if the identity provider is down or misconfigured).
"""

from __future__ import annotations

import secrets
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

import httpx2
import jwt
import structlog
from sqlalchemy import select

from omnidesk.core.db import Database
from omnidesk.core.errors import Unprocessable
from omnidesk.core.net import EgressDenied, EgressPolicy, GuardedTransport
from omnidesk.models import SsoConnection, WorkspaceDomain, WorkspaceMember
from omnidesk.services.oauth import pkce_pair

log = structlog.get_logger(__name__)

TXT_PREFIX = "_omnidesk-challenge"
TXT_VALUE = "omnidesk-domain-verification="
ID_TOKEN_ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512"]

TxtResolver = Callable[[str], Awaitable[list[str]]]


class SsoError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code
        self.message = message or code


async def dns_txt(name: str) -> list[str]:
    import dns.asyncresolver
    import dns.exception
    import dns.resolver

    try:
        answer = await dns.asyncresolver.resolve(name, "TXT", lifetime=5)
    except (dns.resolver.NXDOMAIN, dns.resolver.NoAnswer):
        return []
    except dns.exception.DNSException as exc:
        raise SsoError("dns_error", f"DNS lookup failed: {type(exc).__name__}") from exc
    return [b"".join(r.strings).decode(errors="replace") for r in answer]  # type: ignore[attr-defined]


def normalize_domain(raw: str) -> str:
    domain = raw.strip().lower().rstrip(".")
    if domain.startswith("@"):
        domain = domain[1:]
    labels = domain.split(".")
    if (len(labels) < 2 or len(domain) > 253 or any(not label or len(label) > 63 for label in labels)
            or not all(c.isalnum() or c == "-" for label in labels for c in label)
            or any(label.startswith("-") or label.endswith("-") for label in labels) or labels[-1].isdigit()):
        raise Unprocessable("Enter a domain like example.com.", code="invalid_domain")
    return domain


def email_domain(email: str) -> str:
    return email.rsplit("@", 1)[-1].strip().lower()


@dataclass(frozen=True)
class SsoIdentity:
    subject: str
    email: str
    name: str | None


class SsoService:
    def __init__(self, db: Database, egress: EgressPolicy) -> None:
        self.db = db
        self.egress = egress
        self.txt_resolver: TxtResolver = dns_txt
        self.http_transport: httpx2.AsyncBaseTransport | None = None  # tests may inject a transport

    def _client(self) -> httpx2.AsyncClient:
        return httpx2.AsyncClient(transport=self.http_transport or GuardedTransport(self.egress), timeout=15,
                                  follow_redirects=False)

    async def _get_json(self, url: str) -> dict[str, Any]:
        try:
            self.egress.validate_url(url)
            async with self._client() as client:
                response = await client.get(url, headers={"Accept": "application/json"})
        except EgressDenied as exc:
            raise SsoError("url_not_allowed", f"{url}: {exc.reason}") from exc
        except httpx2.HTTPError as exc:
            raise SsoError("provider_unreachable", f"Could not reach {url}: {type(exc).__name__}") from exc
        if response.status_code != 200:
            raise SsoError("provider_error", f"{url} returned HTTP {response.status_code}")
        try:
            body = response.json()
        except ValueError as exc:
            raise SsoError("provider_error", f"{url} did not return JSON") from exc
        if not isinstance(body, dict):
            raise SsoError("provider_error", f"{url} did not return a JSON object")
        return body

    # ---- domains ----------------------------------------------------------------------------
    @staticmethod
    def new_token() -> str:
        return secrets.token_urlsafe(24)

    async def check_domain(self, domain: WorkspaceDomain) -> bool:
        records = await self.txt_resolver(f"{TXT_PREFIX}.{domain.domain}")
        expected = f"{TXT_VALUE}{domain.token}"
        return any(secrets.compare_digest(r.strip().strip('"'), expected) for r in records)

    # ---- provider discovery -------------------------------------------------------------------
    async def discover(self, issuer: str) -> dict[str, str]:
        issuer = issuer.strip().rstrip("/")
        doc = await self._get_json(f"{issuer}/.well-known/openid-configuration")
        if str(doc.get("issuer", "")).rstrip("/") != issuer:
            raise SsoError("issuer_mismatch", "The provider's discovery document names a different issuer.")
        out = {}
        for key in ("authorization_endpoint", "token_endpoint", "jwks_uri"):
            value = doc.get(key)
            if not isinstance(value, str):
                raise SsoError("discovery_incomplete", f"The discovery document has no {key}.")
            try:
                self.egress.validate_url(value)
            except EgressDenied as exc:
                raise SsoError("url_not_allowed", f"{key}: {exc.reason}") from exc
            out[key] = value
        userinfo = doc.get("userinfo_endpoint")
        out["userinfo_endpoint"] = userinfo if isinstance(userinfo, str) else ""
        return out

    # ---- sign-in --------------------------------------------------------------------------------
    @staticmethod
    def authorization_url(connection: SsoConnection, redirect_uri: str, login_hint: str) -> tuple[str, dict[str, str]]:
        verifier, challenge = pkce_pair()
        state, nonce = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
        params = {"response_type": "code", "client_id": connection.client_id, "redirect_uri": redirect_uri,
                  "scope": "openid email profile", "state": state, "nonce": nonce, "login_hint": login_hint,
                  "code_challenge": challenge, "code_challenge_method": "S256"}
        sep = "&" if "?" in connection.authorization_endpoint else "?"
        return f"{connection.authorization_endpoint}{sep}{urlencode(params)}", {
            "s": state, "v": verifier, "n": nonce}

    async def exchange(self, connection: SsoConnection, client_secret: str, *, code: str, verifier: str,
                       nonce: str, redirect_uri: str) -> SsoIdentity:
        try:
            self.egress.validate_url(connection.token_endpoint)
            async with self._client() as client:
                response = await client.post(connection.token_endpoint, data={
                    "grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri,
                    "client_id": connection.client_id, "client_secret": client_secret, "code_verifier": verifier},
                    headers={"Accept": "application/json"})
        except EgressDenied as exc:
            raise SsoError("url_not_allowed", exc.reason) from exc
        except httpx2.HTTPError as exc:
            raise SsoError("provider_unreachable", type(exc).__name__) from exc
        if response.status_code != 200:
            raise SsoError("token_exchange_failed", f"The identity provider returned HTTP {response.status_code}.")
        id_token = (response.json() or {}).get("id_token")
        if not isinstance(id_token, str):
            raise SsoError("token_exchange_failed", "The identity provider returned no ID token.")
        jwks = await self._get_json(connection.jwks_uri)
        try:
            header = jwt.get_unverified_header(id_token)
            keys = jwt.PyJWKSet.from_dict(jwks).keys
            key = next((k for k in keys if k.key_id == header.get("kid")), None) if header.get("kid") else (
                keys[0] if len(keys) == 1 else None)
            if key is None:
                raise SsoError("invalid_token", "No matching signing key in the provider's JWKS.")
            claims: dict[str, Any] = jwt.decode(
                id_token, key.key, algorithms=ID_TOKEN_ALGORITHMS, audience=connection.client_id,
                issuer=connection.issuer, leeway=60, options={"require": ["exp", "iat", "iss", "aud", "sub"]})
        except (jwt.PyJWTError, jwt.PyJWKSetError) as exc:
            raise SsoError("invalid_token", f"ID token rejected: {type(exc).__name__}") from exc
        if not secrets.compare_digest(str(claims.get("nonce", "")), nonce):
            raise SsoError("invalid_token", "ID token nonce mismatch.")
        email = str(claims.get("email") or claims.get("preferred_username") or "").strip().lower()
        if "@" not in email:
            raise SsoError("email_missing", "The identity provider did not send an email address.")
        if claims.get("email_verified") is False:
            raise SsoError("email_unverified", "The identity provider marks this email as unverified.")
        return SsoIdentity(subject=str(claims["sub"]), email=email, name=claims.get("name"))

    # ---- lookups (system session; used before anyone is signed in) -------------------------------
    async def connection_for_email(self, email: str) -> SsoConnection | None:
        async with self.db.system_session() as system:
            return (await system.execute(
                select(SsoConnection).join(WorkspaceDomain, WorkspaceDomain.workspace_id == SsoConnection.workspace_id)
                .where(WorkspaceDomain.domain == email_domain(email), WorkspaceDomain.verified_at.is_not(None),
                       SsoConnection.enabled.is_(True)))).scalar_one_or_none()

    async def enforced_for(self, email: str, user_id: uuid.UUID | None) -> bool:
        """True when this address must sign in through SSO (owners of the enforcing workspace are exempt)."""
        async with self.db.system_session() as system:
            connection = (await system.execute(
                select(SsoConnection).join(WorkspaceDomain, WorkspaceDomain.workspace_id == SsoConnection.workspace_id)
                .where(WorkspaceDomain.domain == email_domain(email), WorkspaceDomain.verified_at.is_not(None),
                       SsoConnection.enabled.is_(True), SsoConnection.enforce.is_(True)))).scalar_one_or_none()
            if connection is None:
                return False
            if user_id is not None:
                role = (await system.execute(select(WorkspaceMember.role).where(
                    WorkspaceMember.workspace_id == connection.workspace_id,
                    WorkspaceMember.user_id == user_id))).scalar_one_or_none()
                if role == "owner":
                    return False
            return True
