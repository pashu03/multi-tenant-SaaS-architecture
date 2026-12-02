"""Retention purge: old operational data is minimised or removed; recent data and user content stay."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from sqlalchemy import func, select, update

from omnidesk.core.security import utcnow
from omnidesk.models import (
    AuditLog,
    McpExecution,
    Notification,
    SearchHistory,
    Task,
    UserSession,
)


async def test_retention_purge(make_user: Any, services: Any, tools_server: Any) -> None:
    user = await make_user()
    server = (await user.post(user.ws("/mcp/servers"), json={"name": "Tools", "url": tools_server.url})).json()
    tools = {t["name"]: t for t in (await user.post(user.ws(f"/mcp/servers/{server['id']}/discover"))).json()["tools"]}
    await user.patch(user.ws(f"/mcp/tools/{tools['echo']['id']}"), json={"enabled": True})
    for text in ("old-payload", "ancient", "recent"):
        await user.post(user.ws(f"/mcp/tools/{tools['echo']['id']}/execute"), json={"arguments": {"text": text}})
    await user.post(user.ws("/tasks"), json={"title": "Keep me", "remind_at": utcnow().isoformat()})
    await services.productivity.task_reminders()  # creates a notification
    await user.get(user.ws("/search"), params={"q": "anything"})

    now = utcnow()
    async with services.db.system_session() as s:
        rows = {e.arguments["text"]: e.id for e in (await s.execute(select(McpExecution))).scalars()}
        await s.execute(update(McpExecution).where(McpExecution.id == rows["old-payload"]).values(
            created_at=now - timedelta(days=40)))
        await s.execute(update(McpExecution).where(McpExecution.id == rows["ancient"]).values(
            created_at=now - timedelta(days=400)))
        await s.execute(update(Notification).values(read_at=now - timedelta(days=100)))
        await s.execute(update(SearchHistory).values(created_at=now - timedelta(days=200)))
        await s.execute(update(Task).values(created_at=now - timedelta(days=1000)))
        await s.execute(update(UserSession).values(revoked_at=now - timedelta(days=45)))
        old_audit = (await s.execute(select(AuditLog.id).limit(1))).scalar_one()
        await s.execute(update(AuditLog).where(AuditLog.id == old_audit).values(created_at=now - timedelta(days=800)))

    counts = await services.retention.purge()
    assert counts["execution_payloads_cleared"] == 1 and counts["executions_deleted"] == 1
    assert counts["notifications_deleted"] == 1 and counts["search_history_deleted"] == 1
    assert counts["sessions_deleted"] >= 1 and counts["audit_logs_deleted"] == 1

    async with services.db.system_session() as s:
        left = {e.id: e for e in (await s.execute(select(McpExecution))).scalars()}
        assert rows["ancient"] not in left
        assert left[rows["old-payload"]].arguments == {} and left[rows["old-payload"]].result is None
        assert left[rows["recent"]].arguments == {"text": "recent"} and left[rows["recent"]].result is not None
        assert (await s.execute(select(func.count()).select_from(Task))).scalar_one() == 1  # user content kept
        assert (await s.execute(select(func.count()).select_from(AuditLog).where(
            AuditLog.id == old_audit))).scalar_one() == 0

    assert sum((await services.retention.purge()).values()) == 0  # idempotent
    # the scheduler runs it at most once per interval
    services.retention._last_run = None
    assert await services.retention.tick() is not None and await services.retention.tick() is None
