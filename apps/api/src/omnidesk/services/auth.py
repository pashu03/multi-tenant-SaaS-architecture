"""Authentication: accounts, single-use email tokens and rotating refresh-token sessions."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.core.config import Settings
from omnidesk.core.errors import Unauthorized
from omnidesk.core.security import constant_time_equals, hash_token, new_token, utcnow
from omnidesk.models import EmailToken, User, UserSession
from omnidesk.services.audit import RequestMeta

VERIFY_EMAIL = "verify_email"
RESET_PASSWORD = "reset_password"  # noqa: S105 - token purpose, not a secret


@dataclass(frozen=True)
class IssuedSession:
    session: UserSession
    refresh_token: str


async def find_user_by_email(session: AsyncSession, email: str) -> User | None:
    return (await session.execute(select(User).where(User.email == email.strip()))).scalar_one_or_none()


async def issue_email_token(session: AsyncSession, settings: Settings, user: User, purpose: str) -> str:
    # Invalidate earlier unused tokens for the same purpose so only the newest link works.
    await session.execute(
        update(EmailToken)
        .where(EmailToken.user_id == user.id, EmailToken.purpose == purpose, EmailToken.used_at.is_(None))
        .values(used_at=utcnow())
    )
    ttl = settings.email_verification_ttl if purpose == VERIFY_EMAIL else settings.password_reset_ttl
    token = new_token()
    session.add(EmailToken(user_id=user.id, purpose=purpose, token_hash=hash_token(token),
                           expires_at=utcnow() + timedelta(seconds=ttl)))
    await session.flush()
    return token


async def consume_email_token(session: AsyncSession, token: str, purpose: str) -> User | None:
    row = (await session.execute(
        select(EmailToken).where(EmailToken.token_hash == hash_token(token), EmailToken.purpose == purpose)
        .with_for_update()
    )).scalar_one_or_none()
    if row is None or row.used_at is not None or row.expires_at <= utcnow():
        return None
    row.used_at = utcnow()
    return await session.get(User, row.user_id)


async def create_session(session: AsyncSession, settings: Settings, user: User, meta: RequestMeta) -> IssuedSession:
    secret = new_token()
    user_session = UserSession(
        user_id=user.id,
        refresh_token_hash=hash_token(secret),
        ip_address=meta.ip_address,
        user_agent=(meta.user_agent or "")[:512] or None,
        expires_at=utcnow() + timedelta(seconds=settings.refresh_token_ttl),
        last_used_at=utcnow(),
    )
    session.add(user_session)
    user.last_login_at = utcnow()
    await session.flush()
    return IssuedSession(user_session, f"{user_session.id}.{secret}")


async def rotate_session(session: AsyncSession, refresh_token: str, meta: RequestMeta) -> tuple[User, IssuedSession]:
    """Validate a refresh token and rotate it. A replayed (stale) token revokes the whole session."""
    try:
        sid_raw, secret = refresh_token.split(".", 1)
        sid = uuid.UUID(sid_raw)
    except ValueError as exc:
        raise Unauthorized(code="not_authenticated") from exc
    user_session = (await session.execute(
        select(UserSession).where(UserSession.id == sid).with_for_update()
    )).scalar_one_or_none()
    if user_session is None or user_session.revoked_at is not None or user_session.expires_at <= utcnow():
        raise Unauthorized(code="not_authenticated")
    if not constant_time_equals(user_session.refresh_token_hash, hash_token(secret)):
        user_session.revoked_at = utcnow()
        user_session.revoked_reason = "refresh_token_reuse"
        await session.commit()  # persist the revocation even though the request fails
        raise Unauthorized("Session revoked: refresh token reuse detected.", code="not_authenticated")
    user = await session.get(User, user_session.user_id)
    if user is None or not user.is_active:
        raise Unauthorized(code="not_authenticated")
    new_secret = new_token()
    user_session.refresh_token_hash = hash_token(new_secret)
    user_session.rotation_counter += 1
    user_session.last_used_at = utcnow()
    if meta.ip_address:
        user_session.ip_address = meta.ip_address
    await session.flush()
    return user, IssuedSession(user_session, f"{user_session.id}.{new_secret}")


async def revoke_session(session: AsyncSession, session_id: uuid.UUID, reason: str = "logout") -> None:
    await session.execute(
        update(UserSession).where(UserSession.id == session_id, UserSession.revoked_at.is_(None))
        .values(revoked_at=utcnow(), revoked_reason=reason)
    )


async def revoke_all_sessions(session: AsyncSession, user_id: uuid.UUID, *, except_id: uuid.UUID | None = None,
                              reason: str) -> None:
    stmt = update(UserSession).where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
    if except_id is not None:
        stmt = stmt.where(UserSession.id != except_id)
    await session.execute(stmt.values(revoked_at=utcnow(), revoked_reason=reason))
