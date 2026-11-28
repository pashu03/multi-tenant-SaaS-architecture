"""Social login providers (OAuth 2.0 authorization code + PKCE; OpenID Connect for Google).

Security: `state` (CSRF), PKCE S256 (code interception), OIDC `nonce` (ID-token replay) are generated
per attempt and kept in a signed, HttpOnly, 10-minute cookie. Accounts are linked to an existing user
only when the provider asserts the email is verified.
"""

from __future__ import annotations

import base64
import hashlib
import secrets
from dataclasses import dataclass
from typing import Any, Protocol
from urllib.parse import urlencode

import httpx
import jwt

from omnidesk.core.config import Settings


class OAuthError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


@dataclass(frozen=True)
class OAuthIdentity:
    provider: str
    account_id: str
    email: str | None
    email_verified: bool
    name: str | None
    avatar_url: str | None


@dataclass(frozen=True)
class AuthorizationRequest:
    url: str
    state: str
    code_verifier: str
    nonce: str


def pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    return verifier, challenge


class Provider(Protocol):
    id: str
    name: str

    def authorization_request(self, redirect_uri: str) -> AuthorizationRequest: ...

    async def exchange(self, code: str, code_verifier: str, nonce: str, redirect_uri: str) -> OAuthIdentity: ...


class GoogleProvider:
    id = "google"
    name = "Google"
    AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
    TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - public endpoint
    JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
    ISSUERS = ("https://accounts.google.com", "accounts.google.com")

    def __init__(self, client_id: str, client_secret: str, http: httpx.AsyncClient) -> None:
        self.client_id, self.client_secret, self.http = client_id, client_secret, http
        self._jwks = jwt.PyJWKClient(self.JWKS_URL, cache_keys=True)

    def authorization_request(self, redirect_uri: str) -> AuthorizationRequest:
        verifier, challenge = pkce_pair()
        state, nonce = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
        query = urlencode({
            "client_id": self.client_id, "redirect_uri": redirect_uri, "response_type": "code",
            "scope": "openid email profile", "state": state, "nonce": nonce,
            "code_challenge": challenge, "code_challenge_method": "S256", "prompt": "select_account",
        })
        return AuthorizationRequest(f"{self.AUTH_URL}?{query}", state, verifier, nonce)

    async def exchange(self, code: str, code_verifier: str, nonce: str, redirect_uri: str) -> OAuthIdentity:
        resp = await self.http.post(self.TOKEN_URL, data={
            "code": code, "client_id": self.client_id, "client_secret": self.client_secret,
            "redirect_uri": redirect_uri, "grant_type": "authorization_code", "code_verifier": code_verifier,
        })
        if resp.status_code != 200:
            raise OAuthError("oauth_exchange_failed")
        id_token = resp.json().get("id_token")
        if not id_token:
            raise OAuthError("oauth_exchange_failed")
        try:
            key = self._jwks.get_signing_key_from_jwt(id_token)
            claims: dict[str, Any] = jwt.decode(id_token, key.key, algorithms=["RS256"], audience=self.client_id,
                                                issuer=list(self.ISSUERS))
        except jwt.PyJWTError as exc:
            raise OAuthError("oauth_invalid_token") from exc
        if not secrets.compare_digest(str(claims.get("nonce", "")), nonce):
            raise OAuthError("oauth_invalid_token")
        return OAuthIdentity("google", str(claims["sub"]), claims.get("email"), bool(claims.get("email_verified")),
                             claims.get("name"), claims.get("picture"))


class GitHubProvider:
    id = "github"
    name = "GitHub"
    AUTH_URL = "https://github.com/login/oauth/authorize"
    TOKEN_URL = "https://github.com/login/oauth/access_token"  # noqa: S105 - public endpoint
    API = "https://api.github.com"

    def __init__(self, client_id: str, client_secret: str, http: httpx.AsyncClient) -> None:
        self.client_id, self.client_secret, self.http = client_id, client_secret, http

    def authorization_request(self, redirect_uri: str) -> AuthorizationRequest:
        verifier, challenge = pkce_pair()
        state = secrets.token_urlsafe(24)
        query = urlencode({
            "client_id": self.client_id, "redirect_uri": redirect_uri, "scope": "read:user user:email",
            "state": state, "code_challenge": challenge, "code_challenge_method": "S256", "allow_signup": "true",
        })
        return AuthorizationRequest(f"{self.AUTH_URL}?{query}", state, verifier, "")

    async def exchange(self, code: str, code_verifier: str, nonce: str, redirect_uri: str) -> OAuthIdentity:
        resp = await self.http.post(self.TOKEN_URL, headers={"Accept": "application/json"}, data={
            "client_id": self.client_id, "client_secret": self.client_secret, "code": code,
            "redirect_uri": redirect_uri, "code_verifier": code_verifier,
        })
        token = resp.json().get("access_token") if resp.status_code == 200 else None
        if not token:
            raise OAuthError("oauth_exchange_failed")
        headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                   "X-GitHub-Api-Version": "2022-11-28"}
        user_resp = await self.http.get(f"{self.API}/user", headers=headers)
        emails_resp = await self.http.get(f"{self.API}/user/emails", headers=headers)
        if user_resp.status_code != 200 or emails_resp.status_code != 200:
            raise OAuthError("oauth_profile_failed")
        profile = user_resp.json()
        primary = next((e for e in emails_resp.json() if e.get("primary") and e.get("verified")), None)
        return OAuthIdentity("github", str(profile["id"]), primary["email"] if primary else None,
                             primary is not None, profile.get("name") or profile.get("login"),
                             profile.get("avatar_url"))


def build_providers(settings: Settings, http: httpx.AsyncClient) -> dict[str, Provider]:
    providers: dict[str, Provider] = {}
    if settings.google_enabled:
        assert settings.google_client_id and settings.google_client_secret
        providers["google"] = GoogleProvider(settings.google_client_id,
                                             settings.google_client_secret.get_secret_value(), http)
    if settings.github_enabled:
        assert settings.github_client_id and settings.github_client_secret
        providers["github"] = GitHubProvider(settings.github_client_id,
                                             settings.github_client_secret.get_secret_value(), http)
    return providers
