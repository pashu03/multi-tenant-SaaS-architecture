"""Enterprise SSO: DNS domain verification, OIDC connection, sign-in with ID-token validation, enforcement."""

from __future__ import annotations

import json
import time
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx2
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from sqlalchemy import update

from omnidesk.models import Subscription

ISSUER = "https://idp.example.com"
CLIENT_ID = "omnidesk-test-client"


class FakeIdp:
    """A minimal OpenID provider: discovery, JWKS, token endpoint issuing RS256 ID tokens."""

    def __init__(self) -> None:
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.key.public_key()))
        self.jwks = {"keys": [jwk | {"kid": "k1", "use": "sig", "alg": "RS256"}]}
        self.codes: dict[str, dict[str, Any]] = {}
        self.issuer = ISSUER

    def issue(self, code: str, nonce: str, **claims: Any) -> None:
        now = int(time.time())
        self.codes[code] = {"iss": ISSUER, "aud": CLIENT_ID, "iat": now, "exp": now + 300, "nonce": nonce,
                            "sub": "idp-user-1", "email": "new.person@acme.example", "email_verified": True,
                            "name": "New Person"} | claims

    def handle(self, request: httpx2.Request) -> httpx2.Response:
        path = request.url.path
        if path == "/.well-known/openid-configuration":
            return httpx2.Response(200, json={
                "issuer": self.issuer, "authorization_endpoint": f"{ISSUER}/authorize",
                "token_endpoint": f"{ISSUER}/token", "jwks_uri": f"{ISSUER}/jwks",
                "userinfo_endpoint": f"{ISSUER}/userinfo"})
        if path == "/jwks":
            return httpx2.Response(200, json=self.jwks)
        if path == "/token":
            form = parse_qs(request.content.decode())
            claims = self.codes.pop(form["code"][0], None)
            if claims is None or form["client_secret"][0] != "s3cret-value" or not form.get("code_verifier"):
                return httpx2.Response(400, json={"error": "invalid_grant"})
            token = jwt.encode(claims, self.key, algorithm="RS256", headers={"kid": "k1"})
            return httpx2.Response(200, json={"access_token": "at", "token_type": "Bearer", "id_token": token})
        return httpx2.Response(404)


async def _enterprise(services: Any, workspace_id: str) -> None:
    async with services.db.system_session() as session:
        await session.execute(update(Subscription).where(Subscription.workspace_id == workspace_id).values(
            plan_key="enterprise"))


async def _sso_login(client: Any, idp: FakeIdp, login_email: str, code: str, **claims: Any) -> httpx2.Response:
    started = await client.post("/api/v1/auth/sso/start", json={"email": login_email})
    assert started.status_code == 200, started.text
    params = parse_qs(urlparse(started.json()["url"]).query)
    assert params["client_id"] == [CLIENT_ID] and params["code_challenge_method"] == ["S256"]
    assert params["login_hint"] == [login_email]
    idp.issue(code, params["nonce"][0], **claims)
    return await client.get("/api/v1/auth/sso/callback", params={"code": code, "state": params["state"][0]})


async def test_sso_end_to_end(make_user: Any, services: Any, new_client: Any) -> None:
    from tests.conftest import PASSWORD
    from tests.test_workspaces import _invite_and_join, _team

    idp = FakeIdp()
    services.sso.http_transport = httpx2.MockTransport(idp.handle)
    txt: dict[str, list[str]] = {}

    async def resolver(name: str) -> list[str]:
        return txt.get(name, [])

    services.sso.txt_resolver = resolver
    try:
        owner = await make_user("owner@acme.example")
        owner.workspace_id = await _team(owner, "Acme")
        existing = await make_user("existing@acme.example")
        await _invite_and_join(owner, existing, owner.workspace_id, "member", services)
        existing.workspace_id = owner.workspace_id

        settings = (await owner.get(owner.ws("/sso"))).json()
        assert settings["available"] is False and "plan" in settings["unavailable_reason"]
        r = await owner.post(owner.ws("/sso/domains"), json={"domain": "acme.example"})
        assert r.status_code == 402 and r.json()["code"] == "plan_feature"
        await _enterprise(services, owner.workspace_id)

        assert (await owner.post(owner.ws("/sso/domains"), json={"domain": "not a domain"})).status_code == 422
        domain = (await owner.post(owner.ws("/sso/domains"), json={"domain": "@ACME.example"})).json()
        assert domain["domain"] == "acme.example" and domain["verified"] is False
        assert domain["txt_name"] == "_omnidesk-challenge.acme.example"
        r = await owner.post(owner.ws(f"/sso/domains/{domain['id']}/verify"))
        assert r.status_code == 422 and r.json()["code"] == "domain_not_verified"
        txt[domain["txt_name"]] = ["unrelated", f'"{domain["txt_value"]}"']
        assert (await owner.post(owner.ws(f"/sso/domains/{domain['id']}/verify"))).json()["verified"] is True

        rival = await make_user("rival@elsewhere.example")
        rival.workspace_id = await _team(rival, "Rival")
        await _enterprise(services, rival.workspace_id)
        claim = (await rival.post(rival.ws("/sso/domains"), json={"domain": "acme.example"})).json()
        txt[claim["txt_name"]] = [claim["txt_value"]]
        r = await rival.post(rival.ws(f"/sso/domains/{claim['id']}/verify"))
        assert r.status_code == 409 and r.json()["code"] == "domain_claimed"

        body = {"issuer": ISSUER, "client_id": CLIENT_ID, "default_role": "member"}
        r = await owner.client.put(owner.ws("/sso"), json=body, headers=owner._headers())
        assert r.status_code == 422 and r.json()["code"] == "client_secret_required"
        idp.issuer = "https://someone-else.example"
        r = await owner.client.put(owner.ws("/sso"), json=body | {"client_secret": "s3cret-value"},
                                   headers=owner._headers())
        assert r.status_code == 422 and r.json()["code"] == "issuer_mismatch"
        idp.issuer = ISSUER
        saved = (await owner.client.put(owner.ws("/sso"), json=body | {"client_secret": "s3cret-value"},
                                        headers=owner._headers())).json()
        assert saved["connection"]["has_client_secret"] is True and saved["connection"]["enforce"] is False
        assert saved["callback_url"].endswith("/api/v1/auth/sso/callback")
        assert "s3cret" not in json.dumps(saved)

        browser = new_client()
        r = await browser.post("/api/v1/auth/sso/start", json={"email": "x@unknown.example"})
        assert r.status_code == 404 and r.json()["code"] == "sso_not_configured"

        # a new person is created, verified and joins the workspace with the default role
        r = await _sso_login(browser, idp, "new.person@acme.example", "code-1")
        assert r.status_code == 302 and r.headers["location"].endswith(f"/w/{owner.workspace_id}")
        me = (await browser.get("/api/v1/me")).json()
        assert me["user"]["email"] == "new.person@acme.example" if "user" in me else me["email"] == \
            "new.person@acme.example"
        members = {m["email"]: m["role"] for m in (await owner.get(owner.ws("/members"))).json()}
        assert members["new.person@acme.example"] == "member"

        # signing in again reuses the account and membership
        again = new_client()
        assert (await _sso_login(again, idp, "new.person@acme.example", "code-2")).status_code == 302
        assert len((await owner.get(owner.ws("/members"))).json()) == 3

        # the provider asserting an address outside the verified domain is refused
        r = await _sso_login(new_client(), idp, "new.person@acme.example", "code-3", sub="idp-user-9",
                             email="victim@gmail.example")
        assert "error=sso_domain_mismatch" in r.headers["location"]
        # a replayed/forged nonce is refused
        attacker = new_client()
        started = await attacker.post("/api/v1/auth/sso/start", json={"email": "new.person@acme.example"})
        state = parse_qs(urlparse(started.json()["url"]).query)["state"][0]
        idp.issue("code-4", "wrong-nonce")
        r = await attacker.get("/api/v1/auth/sso/callback", params={"code": "code-4", "state": state})
        assert "error=invalid_token" in r.headers["location"]
        r = await attacker.get("/api/v1/auth/sso/callback", params={"code": "x", "state": "forged"})
        assert "error=oauth_state_invalid" in r.headers["location"]

        # enforcement: password sign-in is blocked for the domain, except for owners (break-glass)
        r = await owner.client.put(owner.ws("/sso"), json=body | {"enforce": True}, headers=owner._headers())
        assert r.json()["connection"]["enforce"] is True
        blocked = await new_client().post("/api/v1/auth/login", json={"email": existing.email, "password": PASSWORD})
        assert blocked.status_code == 403 and blocked.json()["code"] == "sso_required"
        assert (await new_client().post("/api/v1/auth/login", json={
            "email": owner.email, "password": PASSWORD})).status_code == 200

        logs = {a["action"] for a in (await owner.get(owner.ws("/audit-logs"))).json()["items"]}
        assert {"sso.domain_verified", "sso.configured", "sso.login", "member.joined_via_sso"} <= logs
        assert (await existing.client.delete(existing.ws("/sso"), headers=existing._headers())).status_code == 403
    finally:
        services.sso.http_transport = None
        from omnidesk.services.sso import dns_txt

        services.sso.txt_resolver = dns_txt
