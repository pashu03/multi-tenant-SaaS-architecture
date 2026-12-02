"""In-process background runner: workflow runs, knowledge processing, reminders/alerts and data retention.

Runs inside the API process (so one `npm run dev` runs everything). Every job claims its work with
row locks and leases, so several API processes — or a dedicated worker running the same loop — never
process the same item twice.
"""

from __future__ import annotations

import asyncio
import time
from typing import TYPE_CHECKING

import structlog

if TYPE_CHECKING:
    from omnidesk.api.state import Services

from omnidesk.core.observability import JOB_LATENCY, JOB_RUNS, RUNNER_HEARTBEAT

log = structlog.get_logger(__name__)


async def run_background(services: Services, interval: float = 2.0) -> None:
    log.info("background_runner_started")
    jobs = (("workflows", services.workflows.tick), ("knowledge", services.knowledge.process_pending),
            ("productivity", services.productivity.tick), ("retention", services.retention.tick))
    events = (services.workflows.wake, services.knowledge.wake)
    while True:
        RUNNER_HEARTBEAT.set(time.time())
        for name, job in jobs:
            started = time.perf_counter()
            try:
                await job()
                JOB_RUNS.labels(name, "ok").inc()
            except asyncio.CancelledError:
                raise
            except Exception:
                JOB_RUNS.labels(name, "error").inc()
                log.exception("background_job_failed", job=name)
            finally:
                JOB_LATENCY.labels(name).observe(time.perf_counter() - started)
        waiters = [asyncio.create_task(e.wait()) for e in events]
        try:
            await asyncio.wait(waiters, timeout=interval, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for task in waiters:
                task.cancel()
        for event in events:
            event.clear()
