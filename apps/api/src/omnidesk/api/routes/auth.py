"""/api/v1/auth — registration, verification, login, refresh, logout, password reset, social login."""

from __future__ import annotations

import uuid
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import select

from omnidesk.api import schemas as s
from omnidesk.api.cookies import clear_session_cookies, set_session_cookies
from omnidesk.api.deps import (
    ACCESS_COOKIE,
    REFRESH_COOKIE,
    MetaDep,
    ServicesDep,
    SessionDep,
    rate_limit,
)
from omnidesk.api.serializers import user_out
from omnidesk.core.db import set_rls_context
from omnidesk.core.email import deliver, password_reset_email, verification_email
from omnidesk.core.errors import (
    BadRequest,
    Conflict,
    Forbidden,
    NotFound,
    TooManyRequests,
    Unauthorized,
    Unprocessable,
)
from omnidesk.core.ratelimit import LimitExceeded
from omnidesk.core.security import (
    TokenExpired,
    TokenInvalid,
    constant_time_equals,
    decode_access_token,
    hash_password,
    password_needs_rehash,
    sign_state,
    utcnow,
    validate_password_strength,
    verify_password,
    verify_state,
)
from omnidesk.models import OAuthAccount, User
from omnidesk.services import audit
from omnidesk.services import auth as auth_service
from omnidesk.services.oauth import OAuthError
from omnidesk.services.workspaces import create_workspace

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
OAUTH_COOKIE = "od_oauth"


def _check_password(password: str, email: str) -> None:
    problem = validate_password_strength(password, email)
    if problem:
        raise Unprocessable(problem, code="weak_password", errors=[{"loc": ["body", "password"], "msg": problem}])


def _personal_workspace_name(full_name: str) -> str:
    first = full_name.split()[0] if full_name.split() else "My"
    return f"{first}'s Workspace"[:80]


async def _create_account(session: SessionDep, services: ServicesDep, *, email: str, full_name: str,
                          password_hash: str | None, verified: bool) -> User:
    settings = services.settings
    user = User(email=email, full_name=full_name, password_hash=password_hash,
                email_verified_at=utcnow() if verified else None,
                is_platform_admin=email.lower() in settings.platform_admin_emails, oauth_accounts=[])
    session.add(user)
    await session.flush()
    await set_rls_context(session, user_id=user.id)
    workspace = await create_workspace(session, user=user, name=_personal_workspace_name(full_name),
                                       type_="personal", plan_key=settings.default_plan_key)
    await audit.record(session, "workspace.created", workspace_id=workspace.id, actor_user_id=user.id,
                       target_type="workspace", target_id=workspace.id, metadata={"type": "personal"})
    return user


@router.post("/register", status_code=201, response_model=s.RegisterOut,
             dependencies=[Depends(rate_limit("auth:register"))])
async def register(body: s.RegisterIn, response: Response, services: ServicesDep, session: SessionDep,
                   meta: MetaDep, tasks: BackgroundTasks) -> s.RegisterOut:
    settings = services.settings
    if not settings.registration_open:
        raise Forbidden("Registration is currently closed.", code="registration_closed")
    email = body.email.lower()
    _check_password(body.password, email)
    if await auth_service.find_user_by_email(session, email):
        raise Conflict("An account with this email already exists.", code="email_taken")
    verify = settings.auth_require_email_verification
    user = await _create_account(session, services, email=email, full_name=body.full_name,
                                 password_hash=hash_password(body.password), verified=not verify)
    await audit.record(session, "user.registered", actor_user_id=user.id, target_type="user", target_id=user.id,
                       meta=meta)
    if verify:
        token = await auth_service.issue_email_token(session, settings, user, auth_service.VERIFY_EMAIL)
        url = f"{settings.app_base_url}/verify-email?token={quote(token)}"
        tasks.add_task(deliver, services.email, verification_email(user.email, user.full_name, url))
        return s.RegisterOut(status="verification_required")
    issued = await auth_service.create_session(session, settings, user, meta)
    set_session_cookies(response, settings, issued)
    return s.RegisterOut(status="authenticated", user=user_out(user))


@router.post("/verify-email", response_model=s.UserEnvelope, dependencies=[Depends(rate_limit("auth:verify"))])
async def verify_email(body: s.TokenIn, response: Response, services: ServicesDep, session: SessionDep,
                       meta: MetaDep) -> s.UserEnvelope:
    user = await auth_service.consume_email_token(session, body.token, auth_service.VERIFY_EMAIL)
    if user is None or not user.is_active:
        raise BadRequest("This verification link is invalid or has expired.", code="invalid_token")
    if user.email_verified_at is None:
        user.email_verified_at = utcnow()
    await set_rls_context(session, user_id=user.id)
    await audit.record(session, "user.email_verified", actor_user_id=user.id, target_type="user",
                       target_id=user.id, meta=meta)
    issued = await auth_service.create_session(session, services.settings, user, meta)
    set_session_cookies(response, services.settings, issued)
    return s.UserEnvelope(user=user_out(user))


@router.post("/resend-verification", status_code=202, dependencies=[Depends(rate_limit("auth:resend"))])
async def resend_verification(body: s.EmailIn, services: ServicesDep, session: SessionDep,
                              tasks: BackgroundTasks) -> Response:
    user = await auth_service.find_user_by_email(session, body.email)
    if user is not None and user.is_active and user.email_verified_at is None:
        token = await auth_service.issue_email_token(session, services.settings, user, auth_service.VERIFY_EMAIL)
        url = f"{services.settings.app_base_url}/verify-email?token={quote(token)}"
        tasks.add_task(deliver, services.email, verification_email(user.email, user.full_name, url))
    return Response(status_code=202)


@router.post("/login", response_model=s.UserEnvelope, dependencies=[Depends(rate_limit("auth:login"))])
async def login(body: s.LoginIn, response: Response, services: ServicesDep, session: SessionDep,
                meta: MetaDep) -> s.UserEnvelope:
    email = body.email.lower()
    try:
        await services.limiter.hit(f"auth:login-email:{email}", 20, 900)
    except LimitExceeded as exc:
        raise TooManyRequests(headers={"Retry-After": str(exc.retry_after)}) from exc
    user = await auth_service.find_user_by_email(session, email)
    valid = verify_password(user.password_hash if user else None, body.password)
    if user is None or not valid or not user.is_active:
        if user is not None:
            async with services.db.session(user_id=user.id) as audit_session:
                await audit.record(audit_session, "user.login_failed", actor_user_id=user.id, target_type="user",
                                   target_id=user.id, meta=meta)
        raise Unauthorized("Incorrect email or password.", code="invalid_credentials")
    if services.settings.auth_require_email_verification and user.email_verified_at is None:
        raise Forbidden("Verify your email address before signing in.", code="email_not_verified")
    if await services.sso.enforced_for(user.email, user.id):
        raise Forbidden("Your organization requires signing in with single sign-on.", code="sso_required")
    if user.password_hash and password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(body.password)
    await set_rls_context(session, user_id=user.id)
    issued = await auth_service.create_session(session, services.settings, user, meta)
    await audit.record(session, "user.login", actor_user_id=user.id, target_type="session",
                       target_id=issued.session.id, meta=meta)
    set_session_cookies(response, services.settings, issued)
    return s.UserEnvelope(user=user_out(user))


@router.post("/refresh", response_model=s.UserEnvelope,
             dependencies=[Depends(rate_limit("auth:refresh", per_minute=60))])
async def refresh(request: Request, response: Response, services: ServicesDep, session: SessionDep,
                  meta: MetaDep) -> s.UserEnvelope:
    token = request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise Unauthorized(code="not_authenticated")
    user, issued = await auth_service.rotate_session(session, token, meta)
    set_session_cookies(response, services.settings, issued)
    return s.UserEnvelope(user=user_out(user))


@router.post("/logout", status_code=204)
async def logout(request: Request, services: ServicesDep, session: SessionDep) -> Response:
    session_ids: set[uuid.UUID] = set()
    refresh_token = request.cookies.get(REFRESH_COOKIE, "")
    if "." in refresh_token:
        try:
            session_ids.add(uuid.UUID(refresh_token.split(".", 1)[0]))
        except ValueError:
            pass
    access = request.cookies.get(ACCESS_COOKIE) or (
        request.headers.get("authorization", "")[7:] if request.headers.get("authorization", "").lower()
        .startswith("bearer ") else "")
    if access:
        try:
            session_ids.add(decode_access_token(services.settings, access).session_id)
        except (TokenExpired, TokenInvalid):
            pass
    for sid in session_ids:
        await auth_service.revoke_session(session, sid, "logout")
    response = Response(status_code=204)
    clear_session_cookies(response, services.settings)
    return response


@router.post("/forgot-password", status_code=202, dependencies=[Depends(rate_limit("auth:forgot"))])
async def forgot_password(body: s.EmailIn, services: ServicesDep, session: SessionDep,
                          tasks: BackgroundTasks) -> Response:
    user = await auth_service.find_user_by_email(session, body.email)
    if user is not None and user.is_active:
        token = await auth_service.issue_email_token(session, services.settings, user, auth_service.RESET_PASSWORD)
        url = f"{services.settings.app_base_url}/reset-password?token={quote(token)}"
        tasks.add_task(deliver, services.email, password_reset_email(user.email, user.full_name, url))
    return Response(status_code=202)


@router.post("/reset-password", status_code=204, dependencies=[Depends(rate_limit("auth:reset"))])
async def reset_password(body: s.ResetPasswordIn, services: ServicesDep, session: SessionDep,
                         meta: MetaDep) -> Response:
    user = await auth_service.consume_email_token(session, body.token, auth_service.RESET_PASSWORD)
    if user is None or not user.is_active:
        raise BadRequest("This reset link is invalid or has expired.", code="invalid_token")
    _check_password(body.password, user.email)
    user.password_hash = hash_password(body.password)
    if user.email_verified_at is None:
        user.email_verified_at = utcnow()  # the user proved control of the inbox
    await auth_service.revoke_all_sessions(session, user.id, reason="password_reset")
    await set_rls_context(session, user_id=user.id)
    await audit.record(session, "user.password_reset", actor_user_id=user.id, target_type="user",
                       target_id=user.id, meta=meta)
    return Response(status_code=204)


# ---- social login -------------------------------------------------------------
def _safe_redirect(target: str | None) -> str:
    if not target or not target.startswith("/") or target.startswith("//") or "\\" in target or len(target) > 512:
        return "/app"
    return target


def _callback_url(services: ServicesDep, provider: str) -> str:
    return f"{services.settings.api_base_url}/api/v1/auth/oauth/{provider}/callback"


@router.get("/oauth/{provider}/authorize", include_in_schema=True)
async def oauth_authorize(provider: str, request: Request, services: ServicesDep,
                          redirect_to: Annotated[str | None, Query()] = None) -> RedirectResponse:
    impl = request.app.state.oauth_providers.get(provider)
    if impl is None:
        raise NotFound("This sign-in provider is not configured.", code="provider_not_configured")
    auth_req = impl.authorization_request(_callback_url(services, provider))
    state_cookie = sign_state(services.settings, {
        "p": provider, "s": auth_req.state, "v": auth_req.code_verifier, "n": auth_req.nonce,
        "r": _safe_redirect(redirect_to),
    }, services.settings.oauth_state_ttl)
    response = RedirectResponse(auth_req.url, status_code=302)
    response.set_cookie(OAUTH_COOKIE, state_cookie, max_age=services.settings.oauth_state_ttl, httponly=True,
                        secure=services.settings.cookie_secure, samesite="lax",
                        path=f"/api/v1/auth/oauth/{provider}")
    return response


@router.get("/oauth/{provider}/callback", include_in_schema=True)
async def oauth_callback(provider: str, request: Request, services: ServicesDep, session: SessionDep,
                         meta: MetaDep, code: str | None = None, state: str | None = None,
                         error: str | None = None) -> RedirectResponse:
    base = services.settings.app_base_url

    def fail(reason: str) -> RedirectResponse:
        resp = RedirectResponse(f"{base}/login?error={quote(reason)}", status_code=302)
        resp.delete_cookie(OAUTH_COOKIE, path=f"/api/v1/auth/oauth/{provider}")
        return resp

    impl = request.app.state.oauth_providers.get(provider)
    if impl is None:
        return fail("provider_not_configured")
    if error:
        return fail("oauth_denied")
    try:
        saved = verify_state(services.settings, request.cookies.get(OAUTH_COOKIE, ""))
    except TokenInvalid:
        return fail("oauth_state_invalid")
    if not code or not state or saved.get("p") != provider or not constant_time_equals(str(saved.get("s")), state):
        return fail("oauth_state_invalid")
    try:
        identity = await impl.exchange(code, saved["v"], saved.get("n", ""), _callback_url(services, provider))
    except OAuthError as exc:
        return fail(exc.code)

    account = (await session.execute(
        select(OAuthAccount).where(OAuthAccount.provider == provider,
                                   OAuthAccount.provider_account_id == identity.account_id)
    )).scalar_one_or_none()
    if account is not None:
        user = await session.get(User, account.user_id)
    else:
        if not identity.email or not identity.email_verified:
            return fail("oauth_email_unverified")
        user = await auth_service.find_user_by_email(session, identity.email)
        if user is None:
            if not services.settings.registration_open:
                return fail("registration_closed")
            user = await _create_account(session, services, email=identity.email.lower(),
                                         full_name=(identity.name or identity.email.split("@")[0])[:120],
                                         password_hash=None, verified=True)
            if identity.avatar_url and identity.avatar_url.startswith("https://"):
                user.avatar_url = identity.avatar_url[:1024]
        elif user.email_verified_at is None:
            user.email_verified_at = utcnow()
        session.add(OAuthAccount(user_id=user.id, provider=provider, provider_account_id=identity.account_id,
                                 email=identity.email))
    if user is None or not user.is_active:
        return fail("account_disabled")
    if await services.sso.enforced_for(user.email, user.id):
        return fail("sso_required")
    await set_rls_context(session, user_id=user.id)
    issued = await auth_service.create_session(session, services.settings, user, meta)
    await audit.record(session, "user.login", actor_user_id=user.id, target_type="session",
                       target_id=issued.session.id, metadata={"method": provider}, meta=meta)
    response = RedirectResponse(f"{base}{_safe_redirect(saved.get('r'))}", status_code=302)
    response.delete_cookie(OAUTH_COOKIE, path=f"/api/v1/auth/oauth/{provider}")
    set_session_cookies(response, services.settings, issued)
    return response
