"""OAuth 2.0 clients for *connecting* apps (as opposed to signing in to OmniDesk).

Each provider implements authorization (authorization code + PKCE where supported), code exchange,
token refresh and revocation. Tokens are returned as a plain dict that the connection service
encrypts with the SecretStore:

    {"access_token": str, "refresh_token": str | None, "expires_at": float | None, "scope": str | None}

Google and GitHub reuse the OAuth clients configured for social login. GitHub OAuth Apps accept one
callback URL, but any redirect under it is valid, so register the callback as `<API_BASE_URL>/api/v1/`
to serve both sign-in and app connections from the same GitHub app.
"""

from __future__ import annotations

import time
from typing import Any, Protocol
from urllib.parse import urlencode

import httpx

from omnidesk.core.config import Settings
from omnidesk.integrations.http import ConnectorError


def _tokens_from(body: dict[str, Any], previous: dict[str, Any] | None = None) -> dict[str, Any]:
    access = body.get("access_token")
    if not access:
        raise ConnectorError("oauth_exchange_failed", "The provider did not return an access token.")
    expires_in = body.get("expires_in")
    return {
        "access_token": access,
        # Providers usually omit the refresh token on refresh: keep the one we have.
        "refresh_token": body.get("refresh_token") or (previous or {}).get("refresh_token"),
        "expires_at": time.time() + float(expires_in) if expires_in else None,
        "scope": body.get("scope") or (previous or {}).get("scope"),
    }


class OAuthClient(Protocol):
    provider: str
    name: str
    uses_pkce: bool

    def authorization_url(self, *, scopes: tuple[str, ...], state: str, redirect_uri: str,
                          code_challenge: str) -> str: ...

    async def exchange(self, *, code: str, code_verifier: str, redirect_uri: str) -> dict[str, Any]: ...

    async def refresh(self, tokens: dict[str, Any]) -> dict[str, Any]: ...

    async def revoke(self, tokens: dict[str, Any]) -> None: ...


class _Base:
    provider = ""
    name = ""
    uses_pkce = True
    AUTH_URL = ""
    TOKEN_URL = ""

    def __init__(self, client_id: str, client_secret: str, http: httpx.AsyncClient, timeout: float) -> None:
        self.client_id, self.client_secret, self.http, self.timeout = client_id, client_secret, http, timeout

    async def _token_request(self, data: dict[str, str], *, code: str) -> dict[str, Any]:
        try:
            response = await self.http.post(self.TOKEN_URL, data=data, headers={"Accept": "application/json"},
                                            timeout=self.timeout)
        except httpx.HTTPError as exc:
            raise ConnectorError("connection_failed", f"Could not reach {self.name}.") from exc
        try:
            body = response.json()
        except ValueError:
            body = {}
        # GitHub reports errors with HTTP 200 and an `error` field.
        if response.status_code != 200 or not isinstance(body, dict) or body.get("error"):
            if code == "refresh" and response.status_code in (400, 401):
                raise ConnectorError("auth_failed", f"{self.name} no longer accepts this connection. Reconnect it.")
            raise ConnectorError(f"oauth_{code}_failed", f"{self.name} rejected the authorization.")
        return body

    async def exchange(self, *, code: str, code_verifier: str, redirect_uri: str) -> dict[str, Any]:
        data = {"grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri,
                "client_id": self.client_id, "client_secret": self.client_secret}
        if self.uses_pkce:
            data["code_verifier"] = code_verifier
        return _tokens_from(await self._token_request(data, code="exchange"))

    async def refresh(self, tokens: dict[str, Any]) -> dict[str, Any]:
        if not tokens.get("refresh_token"):
            raise ConnectorError("auth_failed", f"The {self.name} authorization expired. Reconnect the app.")
        data = {"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"],
                "client_id": self.client_id, "client_secret": self.client_secret}
        return _tokens_from(await self._token_request(data, code="refresh"), tokens)


class GoogleConnectClient(_Base):
    provider, name = "google", "Google"
    AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
    TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - public endpoint
    REVOKE_URL = "https://oauth2.googleapis.com/revoke"

    def authorization_url(self, *, scopes: tuple[str, ...], state: str, redirect_uri: str,
                          code_challenge: str) -> str:
        return self.AUTH_URL + "?" + urlencode({
            "client_id": self.client_id, "redirect_uri": redirect_uri, "response_type": "code",
            "scope": " ".join(scopes), "state": state, "code_challenge": code_challenge,
            "code_challenge_method": "S256",
            # offline + consent: Google only returns a refresh token on an explicit consent.
            "access_type": "offline", "prompt": "consent select_account", "include_granted_scopes": "false",
        })

    async def revoke(self, tokens: dict[str, Any]) -> None:
        token = tokens.get("refresh_token") or tokens.get("access_token")
        if token:
            await self.http.post(self.REVOKE_URL, data={"token": token}, timeout=self.timeout)


class GitHubConnectClient(_Base):
    provider, name = "github", "GitHub"
    AUTH_URL = "https://github.com/login/oauth/authorize"
    TOKEN_URL = "https://github.com/login/oauth/access_token"  # noqa: S105 - public endpoint

    def authorization_url(self, *, scopes: tuple[str, ...], state: str, redirect_uri: str,
                          code_challenge: str) -> str:
        return self.AUTH_URL + "?" + urlencode({
            "client_id": self.client_id, "redirect_uri": redirect_uri, "scope": " ".join(scopes),
            "state": state, "code_challenge": code_challenge, "code_challenge_method": "S256",
            "allow_signup": "false",
        })

    async def revoke(self, tokens: dict[str, Any]) -> None:
        token = tokens.get("access_token")
        if token:
            await self.http.request(
                "DELETE", f"https://api.github.com/applications/{self.client_id}/token",
                auth=(self.client_id, self.client_secret), json={"access_token": token},
                headers={"Accept": "application/vnd.github+json"}, timeout=self.timeout)


class LinkedInConnectClient(_Base):
    provider, name = "linkedin", "LinkedIn"
    uses_pkce = False  # LinkedIn's web (confidential client) flow does not support PKCE
    AUTH_URL = "https://www.linkedin.com/oauth/v2/authorization"
    TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken"  # noqa: S105 - public endpoint
    REVOKE_URL = "https://www.linkedin.com/oauth/v2/revoke"

    def authorization_url(self, *, scopes: tuple[str, ...], state: str, redirect_uri: str,
                          code_challenge: str) -> str:
        return self.AUTH_URL + "?" + urlencode({
            "response_type": "code", "client_id": self.client_id, "redirect_uri": redirect_uri,
            "scope": " ".join(scopes), "state": state,
        })

    async def revoke(self, tokens: dict[str, Any]) -> None:
        token = tokens.get("access_token")
        if token:
            await self.http.post(self.REVOKE_URL, data={"client_id": self.client_id,
                                                        "client_secret": self.client_secret, "token": token},
                                 timeout=self.timeout)


def build_oauth_clients(settings: Settings, http: httpx.AsyncClient) -> dict[str, OAuthClient]:
    timeout = settings.connector_timeout_seconds
    clients: dict[str, OAuthClient] = {}
    if settings.google_client_id and settings.google_client_secret:
        clients["google"] = GoogleConnectClient(settings.google_client_id,
                                                settings.google_client_secret.get_secret_value(), http, timeout)
    if settings.github_client_id and settings.github_client_secret:
        clients["github"] = GitHubConnectClient(settings.github_client_id,
                                                settings.github_client_secret.get_secret_value(), http, timeout)
    if settings.linkedin_client_id and settings.linkedin_client_secret:
        clients["linkedin"] = LinkedInConnectClient(settings.linkedin_client_id,
                                                    settings.linkedin_client_secret.get_secret_value(), http,
                                                    timeout)
    return clients


SETUP_HINTS: dict[str, str] = {
    "google": "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (Google Cloud OAuth client) and enable the API.",
    "github": "Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET (GitHub OAuth App).",
    "linkedin": "Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET (LinkedIn developer app).",
}
