"""Database engines, sessions and the row-level-security (RLS) tenant context.

Two engines are used:

* **app** (`DATABASE_URL`) connects as the least-privilege runtime role. That role does not own
  the tables and has no BYPASSRLS, so PostgreSQL enforces the tenant policies on every statement.
* **system** (`DATABASE_SYSTEM_URL`) connects as the schema owner and bypasses RLS. It is used
  only by a few audited, deliberately cross-tenant code paths (invitation lookup by token, account
  deletion, scheduled health checks, migrations).

The tenant context (`app.user_id`, `app.workspace_id`) is stored in the session's `info` and
re-applied with `set_config(..., is_local => true)` at the start of *every* transaction, so it
survives intermediate commits and can never leak between pooled connections.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any

from sqlalchemy import MetaData, event, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Session
from sqlalchemy.pool import NullPool

from omnidesk.core.config import Settings

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)
    # Fetch server-generated values (created_at, ...) via RETURNING so they never lazy-load under asyncio.
    __mapper_args__ = {"eager_defaults": True}


_RLS_KEY = "omnidesk_rls"
_SET_CONTEXT_SQL = text(
    "SELECT set_config('app.user_id', :user_id, true), set_config('app.workspace_id', :workspace_id, true)"
)


class TenantSession(Session):
    """Sync session class behind AsyncSession for the app engine; carries the RLS context."""


@event.listens_for(TenantSession, "after_begin")
def _apply_rls_context(session: Session, _transaction: Any, connection: Any) -> None:
    ctx: RlsContext | None = session.info.get(_RLS_KEY)
    params = ctx.as_params() if ctx else {"user_id": "", "workspace_id": ""}
    connection.execute(_SET_CONTEXT_SQL, params)


@dataclass(frozen=True)
class RlsContext:
    user_id: uuid.UUID | None = None
    workspace_id: uuid.UUID | None = None

    def as_params(self) -> dict[str, str]:
        return {
            "user_id": str(self.user_id) if self.user_id else "",
            "workspace_id": str(self.workspace_id) if self.workspace_id else "",
        }


async def set_rls_context(
    session: AsyncSession, *, user_id: uuid.UUID | None = None, workspace_id: uuid.UUID | None = None,
    keep_user: bool = True,
) -> None:
    """Set the tenant context for this session (current and all future transactions)."""
    current: RlsContext | None = session.info.get(_RLS_KEY)
    if keep_user and user_id is None and current:
        user_id = current.user_id
    ctx = RlsContext(user_id=user_id, workspace_id=workspace_id)
    session.info[_RLS_KEY] = ctx
    await session.execute(_SET_CONTEXT_SQL, ctx.as_params())


def get_rls_context(session: AsyncSession) -> RlsContext | None:
    return session.info.get(_RLS_KEY)


class Database:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        common: dict[str, Any] = {"pool_pre_ping": True}
        if settings.db_use_null_pool:
            common["poolclass"] = NullPool
        else:
            common.update(pool_size=settings.db_pool_size, max_overflow=settings.db_max_overflow)
        self.app_engine: AsyncEngine = create_async_engine(settings.database_url, **common)
        # Small dedicated pool for the few audited cross-tenant paths (the workflow runner uses it every
        # few seconds, so reconnecting each time would be wasteful). Workers that create one event loop
        # per task use NullPool for both engines.
        system_pool: dict[str, Any] = (
            {"poolclass": NullPool} if settings.db_use_null_pool else {"pool_size": 2, "max_overflow": 3})
        self.system_engine: AsyncEngine = create_async_engine(
            settings.database_system_url, pool_pre_ping=True, **system_pool
        )
        self.app_sessions = async_sessionmaker(
            self.app_engine, expire_on_commit=False, sync_session_class=TenantSession
        )
        self.system_sessions = async_sessionmaker(self.system_engine, expire_on_commit=False)

    @asynccontextmanager
    async def session(
        self, *, user_id: uuid.UUID | None = None, workspace_id: uuid.UUID | None = None
    ) -> AsyncIterator[AsyncSession]:
        """Tenant-scoped unit of work (commits on success, rolls back on error)."""
        async with self.app_sessions() as session:
            session.info[_RLS_KEY] = RlsContext(user_id=user_id, workspace_id=workspace_id)
            try:
                yield session
                await session.commit()
            except BaseException:
                await session.rollback()
                raise

    @asynccontextmanager
    async def system_session(self) -> AsyncIterator[AsyncSession]:
        """RLS-bypassing unit of work. Use only for audited cross-tenant operations."""
        async with self.system_sessions() as session:
            try:
                yield session
                await session.commit()
            except BaseException:
                await session.rollback()
                raise

    async def ping(self) -> None:
        async with self.app_engine.connect() as conn:
            await conn.execute(text("SELECT 1"))

    async def dispose(self) -> None:
        await self.app_engine.dispose()
        await self.system_engine.dispose()
