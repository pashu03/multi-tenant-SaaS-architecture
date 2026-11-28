"""Task implementations, kept independent of Celery so they can be unit-tested directly."""

from __future__ import annotations

from datetime import timedelta

import structlog
from sqlalchemy import or_, select

from omnidesk.api.state import Services
from omnidesk.core.security import utcnow
from omnidesk.models import McpServer

log = structlog.get_logger(__name__)


async def mcp_health_sweep(services: Services, *, limit: int = 200) -> dict[str, int]:
    """Probe enabled MCP servers whose last check is older than the configured interval.

    Discovery of *which* servers are due is the only cross-tenant step (system session, ids only).
    Each probe then runs inside that server's own tenant context under RLS.
    """
    interval = timedelta(seconds=services.settings.mcp_health_check_interval_seconds)
    cutoff = utcnow() - interval
    async with services.db.system_session() as system:
        due = (await system.execute(
            select(McpServer.id, McpServer.workspace_id)
            .where(McpServer.enabled.is_(True),
                   or_(McpServer.last_checked_at.is_(None), McpServer.last_checked_at < cutoff))
            .order_by(McpServer.last_checked_at.asc().nulls_first())
            .limit(limit)
        )).all()
    healthy = failed = 0
    for server_id, workspace_id in due:
        async with services.db.session(workspace_id=workspace_id) as session:
            server = await session.get(McpServer, server_id)
            if server is None or not server.enabled:
                continue
            outcome = await services.mcp.test(session, server)
            if outcome.ok:
                healthy += 1
            else:
                failed += 1
    log.info("mcp_health_sweep", checked=len(due), healthy=healthy, failed=failed)
    return {"checked": len(due), "healthy": healthy, "failed": failed}
