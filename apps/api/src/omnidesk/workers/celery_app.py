"""Celery application. Start with:

    celery -A omnidesk.workers.celery_app worker --beat --loglevel=INFO

Tasks are idempotent, bounded (time limits) and acknowledged late, so a crashed worker's task is
redelivered rather than lost.
"""

from __future__ import annotations

import asyncio
from typing import Any

from celery import Celery

from omnidesk.api.state import build_services
from omnidesk.core.config import get_settings
from omnidesk.core.logging import configure_logging
from omnidesk.workers import tasks

_settings = get_settings()
configure_logging(_settings.log_level)

celery = Celery("omnidesk", broker=_settings.redis_url or "redis://localhost:6379/0",
                backend=_settings.redis_url or "redis://localhost:6379/0")
celery.conf.update(
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    task_time_limit=600,
    task_soft_time_limit=540,
    task_serializer="json",
    accept_content=["json"],
    result_expires=3600,
    timezone="UTC",
    enable_utc=True,
    beat_schedule={
        "mcp-health-sweep": {
            "task": "omnidesk.mcp.health_sweep",
            "schedule": max(60, _settings.mcp_health_check_interval_seconds // 2),
        },
    },
)
app = celery  # `celery -A omnidesk.workers.celery_app` discovers `app`


async def _with_services(fn: Any) -> Any:
    # Each task runs in a fresh event loop, so connection pools must not outlive it.
    services = build_services(get_settings().model_copy(update={"db_use_null_pool": True}))
    try:
        return await fn(services)
    finally:
        await services.close()


@celery.task(name="omnidesk.mcp.health_sweep")
def mcp_health_sweep() -> dict[str, int]:
    return asyncio.run(_with_services(tasks.mcp_health_sweep))
