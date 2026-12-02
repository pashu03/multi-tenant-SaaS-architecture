"""Enterprise SSO: verified domains and the OIDC connection (workspace owners), and the SSO sign-in flow."""

from __future__ import annotations

import uuid
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from omnidesk.api import schemas as s
from omnidesk.api.cookies import set_session_cookies
from omnidesk.api.deps import MetaDep, ServicesDep, SessionDep, WorkspaceContext, rate_limit, require
from omnidesk.core.db import set_rls_context
from omnidesk.core.errors import Conflict, Forbidden, NotFound, PaymentRequired, Unprocessable
from omnidesk.core.security import TokenInvalid, constant_time_equals, sign_state, utcnow, verify_state
from omnidesk.models import OAuthAccount, SsoConnection, User, WorkspaceDomain, WorkspaceMember
from omnidesk.services import audit, entitlements
from omnidesk.services import auth as auth_service
from omnidesk.services import workspaces as ws_service
from omnidesk.services.secrets import secret_hint
from omnidesk.services.sso import TXT_PREFIX, TXT_VALUE, SsoError, email_domain, normalize_domain

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/sso", tags=["sso"])
auth_router = APIRouter(prefix="/api/v1/auth/sso", tags=["auth"])

Manage = Annotated[WorkspaceContext, Depends(require("workspace.update"))]
SSO_COOKIE = "od_sso"
COOKIE_PATH = "/api/v1/auth/sso"


def _callback_url(services: ServicesDep) -> str:
    return f"{services.settings.api_base_url}/api/v1/auth/sso/callback"


def _owner_only(ctx: WorkspaceContext) -> None:
    if ctx.role != "owner":
        raise Forbidden("Only workspace owners can change single sign-on.", code="owner_only")


async def _availability(ctx: WorkspaceContext, session: SessionDep) -> str | None:
    if ctx.workspace.type != "team":
        return "Single sign-on is available for team workspaces."
    ent = await entitlements.for_workspace(session, ctx.workspace_id)
    if not ent.has("sso"):
        return f"Single sign-on is not included in the {ent.plan_name} plan."
    return None


async def _require_available(ctx: WorkspaceContext, session: SessionDep) -> None:
    reason = await _availability(ctx, session)
    if reason:
        raise PaymentRequired(reason, code="plan_feature")


def _domain_out(d: WorkspaceDomain) -> s.DomainOut:
    return s.DomainOut(id=d.id, domain=d.domain, verified=d.verified_at is not None, verified_at=d.verified_at,
                       last_checked_at=d.last_checked_at, txt_name=f"{TXT_PREFIX}.{d.domain}",
                       txt_value=f"{TXT_VALUE}{d.token}")


async def _settings(ctx: WorkspaceContext, services: ServicesDep, session: SessionDep) -> s.SsoSettingsOut:
    domains = (await session.execute(select(WorkspaceDomain).order_by(WorkspaceDomain.created_at))).scalars().all()
    conn = (await session.execute(select(SsoConnection))).scalar_one_or_none()
    reason = await _availability(ctx, session)
    return s.SsoSettingsOut(
        available=reason is None, unavailable_reason=reason, callback_url=_callback_url(services),
        domains=[_domain_out(d) for d in domains],
        connection=s.SsoConnectionOut(
            issuer=conn.issuer, client_id=conn.client_id, has_client_secret=conn.client_secret_id is not None,
            default_role=conn.default_role, enabled=conn.enabled, enforce=conn.enforce,
            last_login_at=conn.last_login_at, last_error=conn.last_error, updated_at=conn.updated_at)
        if conn else None)


@router.get("", response_model=s.SsoSettingsOut)
async def get_sso(ctx: Manage, services: ServicesDep, session: SessionDep) -> s.SsoSettingsOut:
    return await _settings(ctx, services, session)


@router.post("/domains", status_code=201, response_model=s.DomainOut)
async def add_domain(body: s.DomainIn, ctx: Manage, services: ServicesDep, session: SessionDep,
                     meta: MetaDep) -> s.DomainOut:
    _owner_only(ctx)
    await _require_available(ctx, session)
    domain = normalize_domain(body.domain)
    if (await session.execute(select(WorkspaceDomain).where(WorkspaceDomain.domain == domain))).first():
        raise Conflict("This domain is already added.", code="domain_exists")
    if int((await session.execute(select(func.count()).select_from(WorkspaceDomain))).scalar_one()) >= 20:
        raise Unprocessable("A workspace can have up to 20 domains.", code="too_many_domains")
    row = WorkspaceDomain(workspace_id=ctx.workspace_id, domain=domain, token=services.sso.new_token())
    session.add(row)
    await session.flush()
    await audit.record(session, "sso.domain_added", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="domain", target_id=row.id, metadata={"domain": domain}, meta=meta)
    return _domain_out(row)


@router.post("/domains/{domain_id}/verify", response_model=s.DomainOut)
async def verify_domain(domain_id: uuid.UUID, ctx: Manage, services: ServicesDep, session: SessionDep,
                        meta: MetaDep) -> s.DomainOut:
    _owner_only(ctx)
    await _require_available(ctx, session)
    row = await session.get(WorkspaceDomain, domain_id)
    if row is None:
        raise NotFound("Domain not found.")
    if row.verified_at is not None:
        return _domain_out(row)
    try:
        found = await services.sso.check_domain(row)
    except SsoError as exc:
        raise Unprocessable(exc.message, code=exc.code) from exc
    row.last_checked_at = utcnow()
    if not found:
        await session.commit()
        raise Unprocessable(f"No TXT record {TXT_PREFIX}.{row.domain} with the expected value was found yet. "
                            "DNS changes can take a while to appear.", code="domain_not_verified")
    async with services.db.system_session() as system:  # a verified domain belongs to one workspace only
        taken = (await system.execute(select(WorkspaceDomain.id).where(
            WorkspaceDomain.domain == row.domain, WorkspaceDomain.verified_at.is_not(None),
            WorkspaceDomain.workspace_id != ctx.workspace_id))).first()
    if taken:
        raise Conflict("Another workspace has already verified this domain.", code="domain_claimed")
    row.verified_at = utcnow()
    try:
        await session.flush()
    except IntegrityError as exc:
        raise Conflict("Another workspace has already verified this domain.", code="domain_claimed") from exc
    await audit.record(session, "sso.domain_verified", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="domain", target_id=row.id, metadata={"domain": row.domain}, meta=meta)
    return _domain_out(row)


@router.delete("/domains/{domain_id}", status_code=204)
async def remove_domain(domain_id: uuid.UUID, ctx: Manage, session: SessionDep, meta: MetaDep) -> Response:
    _owner_only(ctx)
    row = await session.get(WorkspaceDomain, domain_id)
    if row is None:
        raise NotFound("Domain not found.")
    await session.delete(row)
    await audit.record(session, "sso.domain_removed", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="domain", target_id=domain_id, metadata={"domain": row.domain}, meta=meta)
    return Response(status_code=204)


@router.put("", response_model=s.SsoSettingsOut)
async def save_connection(body: s.SsoConnectionIn, ctx: Manage, services: ServicesDep, session: SessionDep,
                          meta: MetaDep) -> s.SsoSettingsOut:
    _owner_only(ctx)
    await _require_available(ctx, session)
    try:
        endpoints = await services.sso.discover(body.issuer)
    except SsoError as exc:
        raise Unprocessable(exc.message, code=exc.code) from exc
    conn = (await session.execute(select(SsoConnection))).scalar_one_or_none()
    if conn is None and not body.client_secret:
        raise Unprocessable("Enter the client secret from your identity provider.", code="client_secret_required")
    if body.enforce:
        verified = (await session.execute(select(WorkspaceDomain.id).where(
            WorkspaceDomain.verified_at.is_not(None)))).first()
        if not verified or not body.enabled:
            raise Unprocessable("Verify at least one domain and enable SSO before enforcing it.",
                                code="enforce_needs_domain")
    if conn is None:
        conn = SsoConnection(workspace_id=ctx.workspace_id, created_by=ctx.user.id)
        session.add(conn)
    conn.issuer = body.issuer.strip().rstrip("/")
    conn.client_id = body.client_id.strip()
    conn.authorization_endpoint = endpoints["authorization_endpoint"]
    conn.token_endpoint = endpoints["token_endpoint"]
    conn.jwks_uri = endpoints["jwks_uri"]
    conn.userinfo_endpoint = endpoints["userinfo_endpoint"] or None
    conn.default_role, conn.enabled, conn.enforce = body.default_role, body.enabled, body.enforce
    conn.last_error = None
    if body.client_secret:
        old = conn.client_secret_id
        secret = await services.secrets.put(session, workspace_id=ctx.workspace_id, purpose="sso_client_secret",
                                            value=body.client_secret, hint=secret_hint(body.client_secret))
        conn.client_secret_id = secret.id
        await session.flush()
        await services.secrets.delete(session, old)
    await session.flush()
    await audit.record(session, "sso.configured", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="sso_connection", target_id=conn.id,
                       metadata={"issuer": conn.issuer, "enabled": conn.enabled, "enforce": conn.enforce}, meta=meta)
    return await _settings(ctx, services, session)


@router.delete("", status_code=204)
async def delete_connection(ctx: Manage, services: ServicesDep, session: SessionDep, meta: MetaDep) -> Response:
    _owner_only(ctx)
    conn = (await session.execute(select(SsoConnection))).scalar_one_or_none()
    if conn is None:
        raise NotFound("Single sign-on is not configured.")
    secret_id = conn.client_secret_id
    await session.delete(conn)
    await session.flush()
    await services.secrets.delete(session, secret_id)
    await audit.record(session, "sso.removed", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="sso_connection", target_id=conn.id, meta=meta)
    return Response(status_code=204)


# ---- sign-in flow ---------------------------------------------------------------------------
def _safe_redirect(target: str | None) -> str | None:
    if not target or not target.startswith("/") or target.startswith("//") or "\\" in target or len(target) > 512:
        return None
    return target


@auth_router.post("/start", dependencies=[Depends(rate_limit("auth:sso"))])
async def start(body: s.SsoStartIn, services: ServicesDep) -> JSONResponse:
    """Look up SSO for an email's domain and return the identity provider URL to send the browser to."""
    email = body.email.lower()
    connection = await services.sso.connection_for_email(email)
    if connection is None:
        raise NotFound("Single sign-on is not set up for this email domain.", code="sso_not_configured")
    url, state = services.sso.authorization_url(connection, _callback_url(services), email)
    cookie = sign_state(services.settings, {**state, "c": str(connection.id), "r": _safe_redirect(body.redirect_to)},
                        services.settings.oauth_state_ttl)
    response = JSONResponse({"url": url})
    response.set_cookie(SSO_COOKIE, cookie, max_age=services.settings.oauth_state_ttl, httponly=True,
                        secure=services.settings.cookie_secure, samesite="lax", path=COOKIE_PATH)
    return response


@auth_router.get("/callback")
async def callback(request: Request, services: ServicesDep, session: SessionDep, meta: MetaDep,
                   code: str | None = None, state: str | None = None, error: str | None = None) -> RedirectResponse:
    base = services.settings.app_base_url

    def fail(reason: str) -> RedirectResponse:
        resp = RedirectResponse(f"{base}/login?error={quote(reason)}", status_code=302)
        resp.delete_cookie(SSO_COOKIE, path=COOKIE_PATH)
        return resp

    if error:
        return fail("sso_denied")
    try:
        saved = verify_state(services.settings, request.cookies.get(SSO_COOKIE, ""))
    except TokenInvalid:
        return fail("oauth_state_invalid")
    if not code or not state or not constant_time_equals(str(saved.get("s")), state):
        return fail("oauth_state_invalid")

    async with services.db.system_session() as system:
        connection = await system.get(SsoConnection, uuid.UUID(str(saved.get("c"))))
        if connection is None or not connection.enabled or connection.client_secret_id is None:
            return fail("sso_not_configured")
        client_secret = await services.secrets.get(system, connection.client_secret_id)
        verified = set((await system.execute(select(WorkspaceDomain.domain).where(
            WorkspaceDomain.workspace_id == connection.workspace_id,
            WorkspaceDomain.verified_at.is_not(None)))).scalars().all())
    try:
        identity = await services.sso.exchange(connection, str(client_secret), code=code, verifier=str(saved["v"]),
                                               nonce=str(saved["n"]), redirect_uri=_callback_url(services))
    except SsoError as exc:
        async with services.db.system_session() as system:
            stored = await system.get(SsoConnection, connection.id)
            if stored is not None:
                stored.last_error = f"{exc.code}: {exc.message}"[:500]
        return fail(exc.code)
    if email_domain(identity.email) not in {d.lower() for d in verified}:
        return fail("sso_domain_mismatch")

    provider = f"sso:{connection.id.hex[:28]}"  # oauth_accounts.provider is 32 chars
    async with services.db.system_session() as system:
        account = (await system.execute(select(OAuthAccount).where(
            OAuthAccount.provider == provider, OAuthAccount.provider_account_id == identity.subject[:255]))
        ).scalar_one_or_none()
        user = await system.get(User, account.user_id) if account else None
        if user is None:
            user = (await system.execute(select(User).where(User.email == identity.email))).scalar_one_or_none()
            if user is not None:
                linked = (await system.execute(select(OAuthAccount).where(
                    OAuthAccount.provider == provider, OAuthAccount.user_id == user.id))).first()
                if linked:  # the same address now arrives with a different subject: refuse
                    return fail("sso_subject_mismatch")
        new_user = user is None
        if user is None:
            from omnidesk.api.routes.auth import _create_account

            user = await _create_account(system, services, email=identity.email,
                                         full_name=(identity.name or identity.email.split("@")[0])[:120],
                                         password_hash=None, verified=True)
        elif user.email_verified_at is None:
            user.email_verified_at = utcnow()
        if not user.is_active:
            return fail("account_disabled")
        if account is None:
            system.add(OAuthAccount(user_id=user.id, provider=provider, provider_account_id=identity.subject[:255],
                                    email=identity.email))
        member = await system.get(WorkspaceMember, (connection.workspace_id, user.id))
        if member is None:
            ent = await entitlements.for_workspace(system, connection.workspace_id)
            cap = ent.limit("members_per_workspace")
            if cap is not None and await ws_service.member_count(system, connection.workspace_id) >= cap:
                await system.rollback()
                return fail("seat_limit")
            system.add(WorkspaceMember(workspace_id=connection.workspace_id, user_id=user.id,
                                       role=connection.default_role))
            await audit.record(system, "member.joined_via_sso", workspace_id=connection.workspace_id,
                               actor_user_id=user.id, target_type="user", target_id=user.id,
                               metadata={"role": connection.default_role, "new_account": new_user}, meta=meta)
        stored = await system.get(SsoConnection, connection.id)
        if stored is not None:
            stored.last_login_at, stored.last_error = utcnow(), None
        await audit.record(system, "sso.login", workspace_id=connection.workspace_id, actor_user_id=user.id,
                           target_type="user", target_id=user.id, meta=meta)
        user_id = user.id

    user = await session.get(User, user_id)
    assert user is not None
    await set_rls_context(session, user_id=user.id)
    issued = await auth_service.create_session(session, services.settings, user, meta)
    await audit.record(session, "user.login", actor_user_id=user.id, target_type="session",
                       target_id=issued.session.id, metadata={"method": "sso"}, meta=meta)
    target = saved.get("r") or f"/w/{connection.workspace_id}"
    response = RedirectResponse(f"{base}{target}", status_code=302)
    response.delete_cookie(SSO_COOKIE, path=COOKIE_PATH)
    set_session_cookies(response, services.settings, issued)
    return response
