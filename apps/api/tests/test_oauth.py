"""Social login callback handling with a fake provider (no network): state, PKCE, linking rules."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest

from omnidesk.services.oauth import AuthorizationRequest, OAuthIdentity, pkce_pair


class FakeProvider:
    id = "github"
    name = "GitHub"

    def __init__(self) -> None:
        self.identity = OAuthIdentity("github", "gh-123", "octo@example.com", True, "Octo Cat", None)
        self.exchanges: list[tuple[str, str]] = []

    def authorization_request(self, redirect_uri: str) -> AuthorizationRequest:
        verifier, challenge = pkce_pair()
        return AuthorizationRequest(f"https://github.example/authorize?code_challenge={challenge}&state=st-1",
                                    "st-1", verifier, "")

    async def exchange(self, code: str, code_verifier: str, nonce: str, redirect_uri: str) -> OAuthIdentity:
        self.exchanges.append((code, code_verifier))
        return self.identity


@pytest.fixture
def provider(app: Any) -> Iterator[FakeProvider]:
    fake = FakeProvider()
    original = app.state.oauth_providers
    app.state.oauth_providers = {"github": fake}
    yield fake
    app.state.oauth_providers = original


async def _authorize(client: Any, redirect_to: str = "/w/abc/overview") -> Any:
    r = await client.get(f"/api/v1/auth/oauth/github/authorize?redirect_to={redirect_to}", follow_redirects=False)
    assert r.status_code == 302 and r.headers["location"].startswith("https://github.example/authorize")
    return r


async def test_oauth_signup_and_login(new_client: Any, provider: FakeProvider) -> None:
    c = new_client()
    meta = (await c.get("/api/v1/meta")).json()
    assert meta["features"]["oauth_providers"] == [{"id": "github", "name": "GitHub"}]
    await _authorize(c)
    r = await c.get("/api/v1/auth/oauth/github/callback?code=abc&state=st-1", follow_redirects=False)
    assert r.status_code == 302 and r.headers["location"] == "http://localhost:3000/w/abc/overview"
    assert provider.exchanges[0][0] == "abc" and len(provider.exchanges[0][1]) >= 43  # PKCE verifier sent
    me = (await c.get("/api/v1/me")).json()
    assert me["email"] == "octo@example.com" and me["email_verified"] is True
    assert me["has_password"] is False and me["oauth_providers"] == ["github"]
    assert len((await c.get("/api/v1/workspaces")).json()) == 1

    again = new_client()
    await _authorize(again)
    r = await again.get("/api/v1/auth/oauth/github/callback?code=def&state=st-1", follow_redirects=False)
    assert r.status_code == 302
    assert (await again.get("/api/v1/me")).json()["id"] == me["id"]  # same account, no duplicate


async def test_oauth_rejects_bad_state_and_open_redirects(new_client: Any, provider: FakeProvider) -> None:
    c = new_client()
    r = await c.get("/api/v1/auth/oauth/github/callback?code=abc&state=st-1", follow_redirects=False)
    assert "error=oauth_state_invalid" in r.headers["location"]  # no state cookie
    await _authorize(c)
    r = await c.get("/api/v1/auth/oauth/github/callback?code=abc&state=forged", follow_redirects=False)
    assert "error=oauth_state_invalid" in r.headers["location"]
    assert provider.exchanges == []  # never exchanged a code without a valid state

    evil = new_client()
    await _authorize(evil, redirect_to="//attacker.example/phish")
    r = await evil.get("/api/v1/auth/oauth/github/callback?code=abc&state=st-1", follow_redirects=False)
    assert r.headers["location"] == "http://localhost:3000/app"


async def test_oauth_links_only_verified_email(new_client: Any, provider: FakeProvider, make_user: Any) -> None:
    existing = await make_user("octo@example.com")
    provider.identity = OAuthIdentity("github", "gh-999", "octo@example.com", False, "Impostor", None)
    c = new_client()
    await _authorize(c)
    r = await c.get("/api/v1/auth/oauth/github/callback?code=x&state=st-1", follow_redirects=False)
    query = parse_qs(urlparse(r.headers["location"]).query)
    assert query["error"] == ["oauth_email_unverified"]  # unverified email can't take over an account

    provider.identity = OAuthIdentity("github", "gh-999", "octo@example.com", True, "Octo", None)
    c2 = new_client()
    await _authorize(c2)
    await c2.get("/api/v1/auth/oauth/github/callback?code=y&state=st-1", follow_redirects=False)
    me = (await c2.get("/api/v1/me")).json()
    assert me["id"] == existing.id and me["oauth_providers"] == ["github"] and me["has_password"] is True
