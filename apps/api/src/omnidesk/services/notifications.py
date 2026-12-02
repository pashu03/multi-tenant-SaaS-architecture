"""In-app notifications with per-person preferences and optional email delivery."""

from __future__ import annotations

import asyncio
import uuid
from html import escape
from typing import Any

import structlog
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.core.config import Settings
from omnidesk.core.email import Email, EmailSender, deliver
from omnidesk.models import MemberPreferences, Notification, User, WorkspaceMember
from omnidesk.models.productivity import NOTIFICATION_KINDS

log = structlog.get_logger(__name__)

EMAIL_BY_DEFAULT = {"approval_requested", "workflow_failed", "task_due", "task_assigned", "billing",
                    "support_access"}


def default_preferences() -> dict[str, dict[str, bool]]:
    return {kind: {"in_app": True, "email": kind in EMAIL_BY_DEFAULT} for kind in NOTIFICATION_KINDS}


def merged_preferences(stored: dict[str, Any] | None) -> dict[str, dict[str, bool]]:
    prefs = default_preferences()
    for kind, value in (stored or {}).items():
        if kind in prefs and isinstance(value, dict):
            prefs[kind].update({k: bool(v) for k, v in value.items() if k in ("in_app", "email")})
    return prefs


class Notifier:
    def __init__(self, settings: Settings, email: EmailSender) -> None:
        self.settings = settings
        self.email = email
        self._pending: set[asyncio.Task[None]] = set()

    async def drain(self) -> None:
        """Wait for queued emails (used by tests and on shutdown)."""
        if self._pending:
            await asyncio.gather(*list(self._pending), return_exceptions=True)

    async def notify(self, session: AsyncSession, *, workspace_id: uuid.UUID, user_id: uuid.UUID, kind: str,
                     title: str, body: str = "", link: str | None = None, dedupe_key: str | None = None) -> None:
        """Create a notification (and email) for one member, honouring their preferences.

        Must run in a session whose RLS context is this workspace. Never raises.
        """
        try:
            if dedupe_key and (await session.execute(select(Notification.id).where(
                    Notification.user_id == user_id, Notification.dedupe_key == dedupe_key))).first():
                return
            stored = await session.get(MemberPreferences, (workspace_id, user_id))
            pref = merged_preferences(stored.notifications if stored else None).get(kind, {"in_app": True,
                                                                                          "email": False})
            if pref["in_app"]:
                session.add(Notification(workspace_id=workspace_id, user_id=user_id, kind=kind, title=title[:200],
                                         body=body[:1000], link=link, dedupe_key=dedupe_key))
                await session.flush()
            if pref["email"]:
                user = await session.get(User, user_id)
                if user is not None:
                    url = f"{self.settings.app_base_url}{link}" if link else self.settings.app_base_url
                    html = (f"<p style='font-family:sans-serif'>{escape(body)}</p>"
                            f"<p><a href='{escape(url, quote=True)}'>Open in OmniDesk</a></p>")
                    # Sent in the background: SMTP must never slow down the action that triggered it.
                    task = asyncio.create_task(deliver(self.email, Email(
                        to=user.email, subject=title[:200], text=f"{body}\n\n{url}", html=html)))
                    self._pending.add(task)
                    task.add_done_callback(self._pending.discard)
        except Exception:
            log.exception("notification_failed", kind=kind)

    async def notify_roles(self, session: AsyncSession, *, workspace_id: uuid.UUID, roles: tuple[str, ...],
                           **kwargs: Any) -> None:
        members = (await session.execute(select(WorkspaceMember.user_id).where(
            WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.role.in_(roles)))).scalars().all()
        for user_id in members:
            await self.notify(session, workspace_id=workspace_id, user_id=user_id, **kwargs)
