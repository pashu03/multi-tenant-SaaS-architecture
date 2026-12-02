"""Workspace analytics for owners and admins (aggregate counts only)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from omnidesk.api import schemas as s
from omnidesk.api.deps import SessionDep, WorkspaceContext, require
from omnidesk.core.errors import Unprocessable
from omnidesk.services.analytics import workspace_analytics

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/analytics", tags=["analytics"])


@router.get("", response_model=s.AnalyticsOut)
async def analytics(ctx: Annotated[WorkspaceContext, Depends(require("audit.read"))], session: SessionDep,
                    days: Annotated[int, Query()] = 30) -> s.AnalyticsOut:
    if days not in (7, 30, 90):
        raise Unprocessable("days must be 7, 30 or 90.", code="invalid_range")
    return s.AnalyticsOut(**await workspace_analytics(session, ctx.workspace_id, days=days,
                                                      tz=ctx.user.timezone or "UTC"))
