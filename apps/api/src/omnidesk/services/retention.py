"""Data retention: purge or minimise old operational data on a schedule.

Runs from the background runner at most once per `RETENTION_INTERVAL_MINUTES`, with the system (owner)
session because it spans tenants. Each statement is bounded (`batch`) so a large backlog is worked off over
several runs without long locks. User content (conversations, documents, tasks, memories, workflows) is
never purged here — it lives until the person or workspace deletes it.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import structlog
from sqlalchemy import and_, delete, null, or_, select, update

from omnidesk.core.config import Settings
from omnidesk.core.db import Database
from omnidesk.core.security import utcnow
from omnidesk.models import (
    AuditLog,
    BillingEvent,
    EmailToken,
    Invitation,
    McpExecution,
    Notification,
    SearchHistory,
    UserSession,
    WorkflowRun,
    WorkflowRunStep,
)

log = structlog.get_logger(__name__)


@dataclass(frozen=True)
class RetentionPolicy:
    execution_payload_days: int     # tool arguments/results are cleared, the log row stays
    executions_days: int            # execution log rows are deleted
    workflow_runs_days: int         # finished runs (and their steps) are deleted
    notifications_read_days: int    # read notifications
    notifications_days: int         # any notification
    search_history_days: int
    audit_days: int                 # 0 = keep forever
    sessions_days: int              # expired or revoked sessions
    tokens_days: int                # used or expired email tokens, expired invitations
    billing_events_days: int

    @classmethod
    def from_settings(cls, s: Settings) -> RetentionPolicy:
        return cls(s.retention_execution_payload_days, s.retention_executions_days, s.retention_workflow_runs_days,
                   s.retention_notifications_read_days, s.retention_notifications_days,
                   s.retention_search_history_days, s.retention_audit_days, s.retention_sessions_days,
                   s.retention_tokens_days, s.retention_billing_events_days)


class RetentionService:
    def __init__(self, settings: Settings, db: Database) -> None:
        self.settings = settings
        self.db = db
        self.policy = RetentionPolicy.from_settings(settings)
        self._last_run: Any = None

    async def tick(self) -> dict[str, int] | None:
        """Called by the background runner every few seconds; does work at most once per interval."""
        if not self.settings.retention_enabled:
            return None
        now = utcnow()
        if self._last_run is not None and now - self._last_run < timedelta(
                minutes=self.settings.retention_interval_minutes):
            return None
        self._last_run = now
        return await self.purge()

    async def purge(self, batch: int = 5000) -> dict[str, int]:
        p, now = self.policy, utcnow()

        def ago(days: int) -> Any:
            return now - timedelta(days=days)

        def ids(model: Any, *where: Any) -> Any:
            return select(model.id).where(*where).limit(batch).scalar_subquery()

        counts: dict[str, int] = {}
        async with self.db.system_session() as system:
            async def run(name: str, stmt: Any) -> None:
                counts[name] = int((await system.execute(stmt)).rowcount or 0)

            await run("executions_deleted", delete(McpExecution).where(McpExecution.id.in_(ids(
                McpExecution, McpExecution.created_at < ago(p.executions_days),
                McpExecution.status != "pending_approval"))))
            await run("execution_payloads_cleared", update(McpExecution).where(McpExecution.id.in_(ids(
                McpExecution, McpExecution.created_at < ago(p.execution_payload_days),
                McpExecution.status.in_(("succeeded", "failed", "rejected")),
                or_(McpExecution.arguments != {}, McpExecution.result.is_not(None))))).values(
                arguments={}, result=null()))  # SQL NULL (plain None would store JSON null)
            finished = WorkflowRun.status.in_(("succeeded", "failed", "cancelled"))
            await run("workflow_runs_deleted", delete(WorkflowRun).where(WorkflowRun.id.in_(ids(
                WorkflowRun, WorkflowRun.created_at < ago(p.workflow_runs_days), finished))))
            await run("workflow_step_payloads_cleared", update(WorkflowRunStep).where(WorkflowRunStep.id.in_(ids(
                WorkflowRunStep, WorkflowRunStep.started_at < ago(p.execution_payload_days),
                WorkflowRunStep.status.in_(("succeeded", "failed", "skipped", "cancelled")),
                or_(WorkflowRunStep.input.is_not(None), WorkflowRunStep.output.is_not(None))))).values(
                input=null(), output=null()))
            await run("notifications_deleted", delete(Notification).where(Notification.id.in_(ids(
                Notification, or_(and_(Notification.read_at.is_not(None),
                                       Notification.read_at < ago(p.notifications_read_days)),
                                  Notification.created_at < ago(p.notifications_days))))))
            await run("search_history_deleted", delete(SearchHistory).where(SearchHistory.id.in_(ids(
                SearchHistory, SearchHistory.created_at < ago(p.search_history_days)))))
            await run("sessions_deleted", delete(UserSession).where(UserSession.id.in_(ids(
                UserSession, or_(UserSession.expires_at < ago(p.sessions_days),
                                 UserSession.revoked_at < ago(p.sessions_days))))))
            await run("email_tokens_deleted", delete(EmailToken).where(EmailToken.id.in_(ids(
                EmailToken, or_(EmailToken.expires_at < ago(p.tokens_days), EmailToken.used_at < ago(p.tokens_days))))))
            await run("invitations_deleted", delete(Invitation).where(Invitation.id.in_(ids(
                Invitation, Invitation.accepted_at.is_(None), Invitation.expires_at < ago(p.tokens_days)))))
            await run("billing_events_deleted", delete(BillingEvent).where(BillingEvent.id.in_(
                select(BillingEvent.id).where(BillingEvent.processed_at < ago(p.billing_events_days))
                .limit(batch).scalar_subquery())))
            if p.audit_days > 0:
                await run("audit_logs_deleted", delete(AuditLog).where(AuditLog.id.in_(ids(
                    AuditLog, AuditLog.created_at < ago(p.audit_days)))))
        total = sum(counts.values())
        if total:
            log.info("retention_purge", **{k: v for k, v in counts.items() if v})
        return counts
