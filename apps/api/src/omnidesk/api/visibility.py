"""Row-visibility rules that sit on top of workspace RLS."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from sqlalchemy import or_

from omnidesk.models import McpExecution

if TYPE_CHECKING:
    from omnidesk.api.deps import WorkspaceContext


def visible_executions(ctx: WorkspaceContext) -> Any:
    """Executions of personal app connections (Gmail, GitHub, …) may contain private data: only the
    person who ran them can see them. MCP-server executions are visible to the whole workspace."""
    return or_(McpExecution.connection_id.is_(None), McpExecution.requested_by == ctx.user.id)
