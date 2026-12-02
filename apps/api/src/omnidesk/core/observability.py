"""Prometheus metrics and OpenTelemetry tracing.

Metrics: HTTP traffic by route *template* (bounded label cardinality), background job runs, and
operational gauges (queues, backlogs, unhealthy integrations) refreshed on each scrape.
Tracing: enabled only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set; FastAPI, SQLAlchemy and httpx spans are
exported over OTLP/HTTP, and log lines carry `trace_id`/`span_id` so logs and traces can be joined.
"""

from __future__ import annotations

import ipaddress
import time
from typing import TYPE_CHECKING, Any

import structlog
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest
from sqlalchemy import func, select

if TYPE_CHECKING:
    from fastapi import FastAPI, Request, Response

    from omnidesk.api.state import Services
    from omnidesk.core.config import Settings

log = structlog.get_logger(__name__)

HTTP_REQUESTS = Counter("omnidesk_http_requests_total", "HTTP requests", ["method", "route", "status"])
HTTP_LATENCY = Histogram("omnidesk_http_request_duration_seconds", "HTTP request latency", ["method", "route"],
                         buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30))
HTTP_IN_FLIGHT = Gauge("omnidesk_http_requests_in_flight", "HTTP requests being served")
# Label is "task", not "job": Prometheus reserves `job` for the scrape target.
JOB_RUNS = Counter("omnidesk_background_job_runs_total", "Background job runs", ["task", "outcome"])
JOB_LATENCY = Histogram("omnidesk_background_job_duration_seconds", "Background job duration", ["task"],
                        buckets=(0.01, 0.05, 0.1, 0.5, 1, 5, 15, 60, 300))
RUNNER_HEARTBEAT = Gauge("omnidesk_background_runner_heartbeat_timestamp_seconds",
                         "Unix time of the background runner's last loop")
QUEUE_DEPTH = Gauge("omnidesk_queue_depth", "Work waiting or in progress", ["queue"])
MCP_SERVERS = Gauge("omnidesk_mcp_servers", "MCP servers by health status", ["status"])
BUILD_INFO = Gauge("omnidesk_build_info", "Build information", ["version", "environment"])


def route_template(request: Request) -> str:
    route = request.scope.get("route")
    return getattr(route, "path", None) or "unmatched"


async def observe_request(request: Request, call_next: Any) -> Response:
    if request.url.path == "/metrics":
        return await call_next(request)  # type: ignore[no-any-return]
    start = time.perf_counter()
    HTTP_IN_FLIGHT.inc()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        return response  # type: ignore[no-any-return]
    finally:
        HTTP_IN_FLIGHT.dec()
        route = route_template(request)
        HTTP_REQUESTS.labels(request.method, route, str(status)).inc()
        HTTP_LATENCY.labels(request.method, route).observe(time.perf_counter() - start)


def metrics_allowed(request: Request, settings: Settings) -> bool:
    """Bearer token when METRICS_TOKEN is set; otherwise loopback/private clients only (never in production)."""
    if not settings.metrics_enabled:
        return False
    if settings.metrics_token is not None:
        sent = request.headers.get("authorization", "")
        import hmac

        return hmac.compare_digest(sent, f"Bearer {settings.metrics_token.get_secret_value()}")
    if settings.is_production:
        return False
    try:
        ip = ipaddress.ip_address((request.client.host if request.client else "") or "")
    except ValueError:
        return request.client is not None and request.client.host in ("testclient", "testserver")
    return ip.is_loopback or ip.is_private


async def refresh_gauges(services: Services) -> None:
    """Operational gauges from the database (cheap aggregate queries, system session)."""
    from omnidesk.core.security import utcnow
    from omnidesk.models import KnowledgeDocument, McpExecution, McpServer, WorkflowRun

    try:
        async with services.db.system_session() as system:
            runs = dict((await system.execute(select(WorkflowRun.status, func.count()).where(
                WorkflowRun.status.in_(("queued", "running", "waiting"))).group_by(WorkflowRun.status))).all())
            backlog = (await system.execute(select(func.count()).select_from(WorkflowRun).where(
                WorkflowRun.status == "queued", WorkflowRun.run_after < utcnow()))).scalar_one()
            processing = (await system.execute(select(func.count()).select_from(KnowledgeDocument).where(
                KnowledgeDocument.status == "processing"))).scalar_one()
            approvals = (await system.execute(select(func.count()).select_from(McpExecution).where(
                McpExecution.status == "pending_approval"))).scalar_one()
            servers = dict((await system.execute(select(McpServer.status, func.count()).where(
                McpServer.enabled.is_(True)).group_by(McpServer.status))).all())
        for status in ("queued", "running", "waiting"):
            QUEUE_DEPTH.labels(f"workflow_{status}").set(int(runs.get(status, 0)))
        QUEUE_DEPTH.labels("workflow_due").set(int(backlog))
        QUEUE_DEPTH.labels("knowledge_processing").set(int(processing))
        QUEUE_DEPTH.labels("tool_approvals_pending").set(int(approvals))
        for status in ("unknown", "healthy", "degraded", "unhealthy", "disconnected"):
            MCP_SERVERS.labels(status).set(int(servers.get(status, 0)))
    except Exception:  # metrics must never break the scrape
        log.exception("metrics_refresh_failed")


def metrics_payload() -> tuple[bytes, str]:
    return generate_latest(), CONTENT_TYPE_LATEST


# ---- tracing --------------------------------------------------------------------------------------
_provider: Any = None


def add_trace_ids(_: Any, __: str, event_dict: dict[str, Any]) -> dict[str, Any]:
    """structlog processor: attach the current trace/span ids when tracing is active."""
    if _provider is None:
        return event_dict
    from opentelemetry import trace

    ctx = trace.get_current_span().get_span_context()
    if ctx.is_valid:
        event_dict["trace_id"] = format(ctx.trace_id, "032x")
        event_dict["span_id"] = format(ctx.span_id, "016x")
    return event_dict


def setup_tracing(app: FastAPI, settings: Settings, version: str) -> None:
    """Create the tracer provider and instrument FastAPI + httpx (must run before the app starts)."""
    global _provider
    if not settings.otel_exporter_otlp_endpoint or _provider is not None:
        return
    from opentelemetry import trace
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
    from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor
    from opentelemetry.sdk.trace.sampling import ParentBased, TraceIdRatioBased

    provider = TracerProvider(
        resource=Resource.create({"service.name": settings.otel_service_name, "service.version": version,
                                  "deployment.environment": settings.app_env}),
        sampler=ParentBased(TraceIdRatioBased(settings.otel_sample_ratio)))
    endpoint = settings.otel_exporter_otlp_endpoint.rstrip("/")
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=f"{endpoint}/v1/traces")))
    trace.set_tracer_provider(provider)
    FastAPIInstrumentor.instrument_app(app, tracer_provider=provider, excluded_urls="healthz,readyz,metrics")
    HTTPXClientInstrumentor().instrument(tracer_provider=provider)
    _provider = provider
    log.info("tracing_enabled", endpoint=endpoint, sample_ratio=settings.otel_sample_ratio)


def instrument_database(services: Services) -> None:
    """Add SQL spans (called at startup, once the engines exist)."""
    if _provider is None:
        return
    from opentelemetry.instrumentation.sqlalchemy import SQLAlchemyInstrumentor

    # The package declares support up to SQLAlchemy <2.1; it only hooks engine cursor events, which 2.1 keeps,
    # so the version check is skipped (verified: SQL spans appear in traces).
    SQLAlchemyInstrumentor().instrument(engines=[services.db.app_engine.sync_engine,
                                                 services.db.system_engine.sync_engine],
                                        tracer_provider=_provider, skip_dep_check=True)


def shutdown_tracing() -> None:
    global _provider
    if _provider is not None:
        _provider.shutdown()
        _provider = None
