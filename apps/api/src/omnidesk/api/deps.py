"""Request dependencies: DB session, authentication, CSRF, tenant context and permissions.

Order of trust for every tenant request:
1. authenticate the user (JWT signature + live, unrevoked session row),
2. load membership of the workspace named in the URL (404 if not a member, so existence never leaks),
3. bind the RLS context to that workspace for the rest of the request,
4. check the specific permission the route requires.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Callable, Coroutine
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.api.state import Services
from omnidesk.core.db import set_rls_context
from omnidesk.core.errors import Forbidden, NotFound, TooManyRequests, Unauthorized
from omnidesk.core.ratelimit import LimitExceeded
from omnidesk.core.security import (
    TokenExpired,
    TokenInvalid,
    constant_time_equals,
    decode_access_token,
    utcnow,
)
from omnidesk.models import User, UserSession, Workspace, WorkspaceMember
from omnidesk.services.audit import RequestMeta
from omnidesk.tenancy import permissions_for

ACCESS_COOKIE = "od_at"
REFRESH_COOKIE = "od_rt"
CSRF_COOKIE = "od_csrf"
CSRF_HEADER = "X-CSRF-Token"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def get_services(request: Request) -> Services:
    return request.app.state.services  # type: ignore[no-any-return]


ServicesDep = Annotated[Services, Depends(get_services)]


async def get_session(services: ServicesDep) -> AsyncIterator[AsyncSession]:
    async with services.db.app_sessions() as session:
        try:
            yield session
            await session.commit()
        except BaseException:
            await session.rollback()
            raise


SessionDep = Annotated[AsyncSession, Depends(get_session, scope="function")]


def request_meta(request: Request) -> RequestMeta:
    ip = request.client.host if request.client else None
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded and request.app.state.trust_proxy:
        ip = forwarded.split(",", 1)[0].strip()
    return RequestMeta(ip_address=ip, user_agent=request.headers.get("user-agent"))


MetaDep = Annotated[RequestMeta, Depends(request_meta)]


@dataclass(frozen=True)
class AuthContext:
    user: User
    session_id: uuid.UUID
    via_cookie: bool


async def _authenticate(request: Request, services: Services, session: AsyncSession) -> AuthContext | None:
    token: str | None = None
    via_cookie = False
    header = request.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        token = header[7:].strip()
    elif ACCESS_COOKIE in request.cookies:
        token = request.cookies[ACCESS_COOKIE]
        via_cookie = True
    if not token:
        return None
    try:
        claims = decode_access_token(services.settings, token)
    except TokenExpired as exc:
        raise Unauthorized("Access token expired.", code="token_expired") from exc
    except TokenInvalid as exc:
        raise Unauthorized(code="not_authenticated") from exc

    row = (await session.execute(
        select(User, UserSession).join(UserSession, UserSession.user_id == User.id)
        .where(User.id == claims.user_id, UserSession.id == claims.session_id)
    )).first()
    if row is None:
        raise Unauthorized(code="not_authenticated")
    user, user_session = row
    if not user.is_active or user_session.revoked_at is not None or user_session.expires_at <= utcnow():
        raise Unauthorized(code="not_authenticated")

    if via_cookie and request.method not in SAFE_METHODS:
        cookie = request.cookies.get(CSRF_COOKIE, "")
        sent = request.headers.get(CSRF_HEADER, "")
        if not cookie or not sent or not constant_time_equals(cookie, sent):
            raise Forbidden("Missing or invalid CSRF token.", code="csrf_failed")

    await set_rls_context(session, user_id=user.id, workspace_id=None, keep_user=False)
    return AuthContext(user=user, session_id=user_session.id, via_cookie=via_cookie)


async def get_auth(request: Request, services: ServicesDep, session: SessionDep) -> AuthContext:
    ctx = await _authenticate(request, services, session)
    if ctx is None:
        raise Unauthorized(code="not_authenticated")
    return ctx


AuthDep = Annotated[AuthContext, Depends(get_auth)]


async def get_verified_auth(auth: AuthDep, services: ServicesDep) -> AuthContext:
    if services.settings.auth_require_email_verification and not auth.user.email_verified:
        raise Forbidden("Verify your email address first.", code="email_not_verified")
    return auth


VerifiedAuthDep = Annotated[AuthContext, Depends(get_verified_auth)]


async def get_platform_admin(auth: VerifiedAuthDep) -> AuthContext:
    if not auth.user.is_platform_admin:
        raise Forbidden("Only platform administrators can do this.", code="forbidden")
    return auth


PlatformAdminDep = Annotated[AuthContext, Depends(get_platform_admin)]


@dataclass(frozen=True)
class WorkspaceContext:
    auth: AuthContext
    workspace: Workspace
    role: str
    permissions: frozenset[str]

    @property
    def user(self) -> User:
        return self.auth.user

    @property
    def workspace_id(self) -> uuid.UUID:
        return self.workspace.id

    def require(self, permission: str) -> None:
        if permission not in self.permissions:
            raise Forbidden(f"Your role ({self.role}) does not allow '{permission}'.", code="forbidden")


async def get_workspace_context(workspace_id: uuid.UUID, auth: VerifiedAuthDep,
                                session: SessionDep) -> WorkspaceContext:
    row = (await session.execute(
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(Workspace.id == workspace_id, WorkspaceMember.user_id == auth.user.id)
    )).first()
    if row is None:
        raise NotFound("Workspace not found.", code="workspace_not_found")
    workspace, role = row
    await set_rls_context(session, user_id=auth.user.id, workspace_id=workspace.id)
    return WorkspaceContext(auth=auth, workspace=workspace, role=role, permissions=permissions_for(role))


WorkspaceDep = Annotated[WorkspaceContext, Depends(get_workspace_context)]


def require(permission: str) -> Callable[..., Coroutine[Any, Any, WorkspaceContext]]:
    async def dependency(ctx: WorkspaceDep) -> WorkspaceContext:
        ctx.require(permission)
        return ctx
    return dependency


def rate_limit(bucket: str, *, per_minute: int | None = None) -> Callable[..., Coroutine[Any, Any, None]]:
    async def dependency(request: Request, services: ServicesDep) -> None:
        limit = per_minute or services.settings.auth_rate_limit_per_minute
        ip = request.client.host if request.client else "unknown"
        try:
            await services.limiter.hit(f"{bucket}:{ip}", limit, 60)
        except LimitExceeded as exc:
            raise TooManyRequests(headers={"Retry-After": str(exc.retry_after)}) from exc
    return dependency
