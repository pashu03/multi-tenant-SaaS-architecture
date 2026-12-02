"""Usage analytics: per-workspace (owners/admins) and platform-wide aggregates (super admin).

Everything here is a count, a sum or a duration. No message text, tool arguments/results, document
content or other customer data is read or returned.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import Date, case, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.models import (
    AiUsageEvent,
    AssistantConversation,
    AssistantMessage,
    KnowledgeDocument,
    McpExecution,
    McpServer,
    Plan,
    SearchHistory,
    Subscription,
    Task,
    User,
    Workflow,
    WorkflowRun,
    WorkflowRunStep,
    Workspace,
)

SERIES = ("ai_requests", "tool_executions", "tool_failures", "workflow_runs", "workflow_failures", "searches")


def _day(column: Any, tz: str) -> Any:
    return cast(func.timezone(tz, column), Date)


async def workspace_analytics(session: AsyncSession, workspace_id: uuid.UUID, *, days: int,
                              tz: str) -> dict[str, Any]:
    """Daily series and top lists for one workspace (RLS session for that workspace)."""
    since = datetime.now(UTC) - timedelta(days=days)
    daily: dict[date, dict[str, int]] = defaultdict(lambda: dict.fromkeys(SERIES, 0))

    async def bucket(series: str, column: Any, value: Any, *where: Any) -> None:
        day = _day(column, tz)
        rows = (await session.execute(select(day, value).where(column >= since, *where).group_by(day))).all()
        for d, n in rows:
            daily[d][series] += int(n or 0)

    await bucket("ai_requests", AssistantMessage.created_at, func.count(), AssistantMessage.kind == "assistant")
    await bucket("ai_requests", WorkflowRunStep.started_at, func.sum(WorkflowRunStep.attempt),
                 WorkflowRunStep.node_type == "ai")
    await bucket("ai_requests", SearchHistory.created_at, func.count(), SearchHistory.kind == "ask",
                 SearchHistory.meta["ai"].as_boolean().is_(True))
    await bucket("ai_requests", AiUsageEvent.created_at, func.count())
    await bucket("tool_executions", McpExecution.created_at, func.count())
    await bucket("tool_failures", McpExecution.created_at, func.count(), McpExecution.status == "failed")
    await bucket("workflow_runs", WorkflowRun.created_at, func.count())
    await bucket("workflow_failures", WorkflowRun.created_at, func.count(), WorkflowRun.status == "failed")
    await bucket("searches", SearchHistory.created_at, func.count())

    today = datetime.now(UTC).astimezone(_zone(tz)).date()
    series = [{"date": (today - timedelta(days=i)).isoformat(), **daily[today - timedelta(days=i)]}
              for i in range(days - 1, -1, -1)]
    totals = {key: sum(row[key] for row in series) for key in SERIES}

    tools = (await session.execute(
        select(McpExecution.server_name, McpExecution.tool_name, func.count(),
               func.count().filter(McpExecution.status == "failed"), func.avg(McpExecution.duration_ms))
        .where(McpExecution.created_at >= since)
        .group_by(McpExecution.server_name, McpExecution.tool_name)
        .order_by(func.count().desc()).limit(10))).all()
    sources = (await session.execute(
        select(McpExecution.source, func.count()).where(McpExecution.created_at >= since)
        .group_by(McpExecution.source))).all()
    workflows = (await session.execute(
        select(Workflow.id, Workflow.name, func.count(WorkflowRun.id),
               func.count().filter(WorkflowRun.status == "failed"),
               func.avg(func.extract("epoch", WorkflowRun.finished_at - WorkflowRun.started_at)))
        .join(WorkflowRun, WorkflowRun.workflow_id == Workflow.id)
        .where(WorkflowRun.created_at >= since)
        .group_by(Workflow.id, Workflow.name).order_by(func.count(WorkflowRun.id).desc()).limit(10))).all()
    members = (await session.execute(
        select(User.id, User.full_name, func.count(AssistantMessage.id))
        .join(AssistantConversation, AssistantConversation.user_id == User.id)
        .join(AssistantMessage, AssistantMessage.conversation_id == AssistantConversation.id)
        .where(AssistantMessage.kind == "assistant", AssistantMessage.created_at >= since)
        .group_by(User.id, User.full_name).order_by(func.count(AssistantMessage.id).desc()).limit(10))).all()
    executions_by_member = dict((await session.execute(
        select(McpExecution.requested_by, func.count()).where(McpExecution.created_at >= since)
        .group_by(McpExecution.requested_by))).all())
    tasks_done = int((await session.execute(select(func.count()).select_from(Task).where(
        Task.completed_at >= since))).scalar_one())

    return {
        "days": days, "timezone": tz, "totals": {**totals, "tasks_completed": tasks_done},
        "daily": series,
        "top_tools": [{"server": server, "tool": tool, "executions": int(n), "failures": int(f),
                       "avg_duration_ms": round(float(avg)) if avg is not None else None}
                      for server, tool, n, f, avg in tools],
        "executions_by_source": {str(src): int(n) for src, n in sources},
        "top_workflows": [{"id": wid, "name": name, "runs": int(n), "failures": int(f),
                           "avg_duration_seconds": round(float(avg), 1) if avg is not None else None}
                          for wid, name, n, f, avg in workflows],
        "members": [{"user_id": uid, "name": name, "ai_requests": int(n),
                     "tool_executions": int(executions_by_member.get(uid, 0))} for uid, name, n in members],
    }


def _zone(tz: str) -> Any:
    from zoneinfo import ZoneInfo

    try:
        return ZoneInfo(tz)
    except (KeyError, ValueError):
        return UTC


async def platform_overview(system: AsyncSession) -> dict[str, Any]:
    """Platform-wide aggregates for the super admin (system session; counts only)."""
    now = datetime.now(UTC)
    day_ago, week_ago, month_ago = now - timedelta(days=1), now - timedelta(days=7), now - timedelta(days=30)
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)

    async def scalar(stmt: Any) -> int:
        return int((await system.execute(stmt)).scalar_one() or 0)

    users = (await system.execute(select(
        func.count(), func.count().filter(User.last_login_at >= month_ago),
        func.count().filter(User.created_at >= week_ago), func.count().filter(User.is_platform_admin.is_(True)),
        func.count().filter(User.is_active.is_(False)), func.count().filter(User.email_verified_at.is_(None)),
    ).select_from(User))).one()
    workspaces = (await system.execute(select(
        func.count(), func.count().filter(Workspace.type == "personal"),
        func.count().filter(Workspace.type == "team")).select_from(Workspace))).one()
    paying = Subscription.stripe_subscription_id.is_not(None) & Subscription.status.in_(
        ("active", "trialing", "past_due"))
    plans = (await system.execute(
        select(Plan.key, Plan.name, Plan.price_monthly_cents, func.count(Subscription.id),
               func.count(Subscription.id).filter(paying))
        .outerjoin(Subscription, Subscription.plan_key == Plan.key)
        .group_by(Plan.key, Plan.name, Plan.price_monthly_cents, Plan.sort_order).order_by(Plan.sort_order))).all()
    mrr = sum(int(price or 0) * int(n_paying) for _, _, price, _, n_paying in plans)
    signups = dict((await system.execute(
        select(cast(User.created_at, Date), func.count()).where(User.created_at >= month_ago)
        .group_by(cast(User.created_at, Date)))).all())
    today = now.date()

    ai_month = (await scalar(select(func.count()).select_from(AssistantMessage).where(
        AssistantMessage.kind == "assistant", AssistantMessage.created_at >= month_start))
        + await scalar(select(func.coalesce(func.sum(WorkflowRunStep.attempt), 0)).where(
            WorkflowRunStep.node_type == "ai", WorkflowRunStep.started_at >= month_start))
        + await scalar(select(func.count()).select_from(SearchHistory).where(
            SearchHistory.kind == "ask", SearchHistory.meta["ai"].as_boolean().is_(True),
            SearchHistory.created_at >= month_start))
        + await scalar(select(func.count()).select_from(AiUsageEvent).where(AiUsageEvent.created_at >= month_start)))
    executions = (await system.execute(select(
        func.count(), func.count().filter(McpExecution.status == "failed"),
        func.percentile_cont(0.95).within_group(McpExecution.duration_ms)).where(
        McpExecution.created_at >= day_ago))).one()
    runs = (await system.execute(select(
        func.count(), func.count().filter(WorkflowRun.status == "failed"),
        func.count().filter(WorkflowRun.status.in_(("queued", "running", "waiting")))).where(
        WorkflowRun.created_at >= day_ago))).one()
    servers = (await system.execute(select(
        func.count(), func.count().filter(McpServer.status == "unhealthy")).select_from(McpServer))).one()
    docs = (await system.execute(select(
        func.count(), func.count().filter(KnowledgeDocument.status == "failed"),
        func.count().filter(KnowledgeDocument.status == "processing"),
        func.coalesce(func.sum(KnowledgeDocument.size_bytes), 0)).select_from(KnowledgeDocument))).one()
    backlog = await scalar(select(func.count()).select_from(WorkflowRun).where(
        WorkflowRun.status == "queued", WorkflowRun.run_after < now - timedelta(minutes=5)))

    return {
        "users": {"total": users[0], "active_30d": users[1], "new_7d": users[2], "admins": users[3],
                  "suspended": users[4], "unverified": users[5]},
        "workspaces": {"total": workspaces[0], "personal": workspaces[1], "team": workspaces[2]},
        "plans": [{"key": k, "name": n, "workspaces": int(w), "paying": int(p)} for k, n, _, w, p in plans],
        "mrr_cents": mrr,
        "signups_30d": [{"date": (today - timedelta(days=i)).isoformat(),
                         "count": int(signups.get(today - timedelta(days=i), 0))} for i in range(29, -1, -1)],
        "usage_month": {"ai_requests": ai_month,
                        "tool_executions": await scalar(select(func.count()).select_from(McpExecution).where(
                            McpExecution.created_at >= month_start)),
                        "workflow_runs": await scalar(select(func.count()).select_from(WorkflowRun).where(
                            WorkflowRun.created_at >= month_start)),
                        "knowledge_documents": int(docs[0]),
                        "knowledge_storage_mb": round(int(docs[3]) / (1024 * 1024), 1)},
        "health_24h": {"tool_executions": int(executions[0]), "tool_failures": int(executions[1]),
                       "tool_p95_ms": round(float(executions[2])) if executions[2] is not None else None,
                       "workflow_runs": int(runs[0]), "workflow_failures": int(runs[1]),
                       "workflow_active": int(runs[2]), "workflow_backlog": backlog,
                       "mcp_servers": int(servers[0]), "mcp_servers_unhealthy": int(servers[1]),
                       "knowledge_failed": int(docs[1]), "knowledge_processing": int(docs[2])},
    }


# Used by the platform workspace list to mark Stripe-managed subscriptions.
STRIPE_MANAGED = case((Subscription.stripe_subscription_id.is_not(None), "stripe"), else_="internal")
