"""FastAPI application factory."""

from __future__ import annotations

import asyncio
import contextlib
import re
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

import httpx
import structlog
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from omnidesk import __version__
from omnidesk.api.routes import (
    admin,
    agents,
    analytics,
    assistant,
    auth,
    billing,
    connections,
    knowledge,
    marketplace,
    mcp,
    me,
    platform,
    productivity,
    sso,
    workflows,
    workspaces,
)
from omnidesk.api.state import Services, build_services
from omnidesk.background import run_background
from omnidesk.core.config import Settings, get_settings
from omnidesk.core.errors import install_error_handlers
from omnidesk.core.logging import configure_logging
from omnidesk.core.observability import (
    BUILD_INFO,
    instrument_database,
    metrics_allowed,
    metrics_payload,
    observe_request,
    refresh_gauges,
    setup_tracing,
    shutdown_tracing,
)
from omnidesk.services.oauth import build_providers

log = structlog.get_logger(__name__)

API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
REQUEST_ID = re.compile(r"[A-Za-z0-9._-]{8,64}")
DOCS_CSP = ("default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
            "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
            "img-src 'self' data: https://fastapi.tiangolo.com; "
            "frame-ancestors 'none'")


def create_app(settings: Settings | None = None, services: Services | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level, json=settings.app_env != "development")

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.services = services or build_services(settings)
        instrument_database(app.state.services)
        app.state.oauth_http = httpx.AsyncClient(timeout=10, follow_redirects=False)
        app.state.oauth_providers = build_providers(settings, app.state.oauth_http)
        log.info("startup", version=__version__, env=settings.app_env,
                 limiter=app.state.services.limiter.backend)
        runner: asyncio.Task[None] | None = None
        if settings.workflow_runner_enabled and settings.app_env != "test":
            runner = asyncio.create_task(run_background(app.state.services,
                                                        settings.workflow_runner_interval_seconds))
        try:
            yield
        finally:
            if runner is not None:
                runner.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await runner
            await app.state.oauth_http.aclose()
            if services is None:
                await app.state.services.close()
                shutdown_tracing()

    app = FastAPI(
        title="OmniDesk AI API", version=__version__, lifespan=lifespan,
        openapi_url="/api/openapi.json", docs_url="/api/docs", redoc_url=None,
        description="Multi-tenant AI workspace platform: identity, workspaces and the MCP Gateway.",
    )
    app.state.trust_proxy = settings.is_production
    install_error_handlers(app)
    BUILD_INFO.labels(__version__, settings.app_env).set(1)
    setup_tracing(app, settings, __version__)

    if settings.cors_origins:
        app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True,
                           allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
                           allow_headers=["Content-Type", "X-CSRF-Token", "Authorization"])

    @app.middleware("http")
    async def security_headers(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        # Echoed into logs and the response: accept only short, safe ids from clients/proxies.
        sent = request.headers.get("x-request-id", "")
        request_id = sent if REQUEST_ID.fullmatch(sent) else uuid.uuid4().hex
        structlog.contextvars.bind_contextvars(request_id=request_id)
        try:
            response = await call_next(request)
        finally:
            structlog.contextvars.clear_contextvars()
        response.headers["X-Request-ID"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Content-Security-Policy"] = DOCS_CSP if request.url.path == "/api/docs" else API_CSP
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()"
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Cross-Origin-Resource-Policy"] = "same-site"
        response.headers.setdefault("Cache-Control", "no-store")
        if settings.cookie_secure:
            response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains"
        return response

    app.middleware("http")(observe_request)

    @app.get("/metrics", include_in_schema=False)
    async def metrics(request: Request) -> Response:
        if not metrics_allowed(request, settings):
            return Response(status_code=404)
        await refresh_gauges(request.app.state.services)
        body, content_type = metrics_payload()
        return Response(body, media_type=content_type, headers={"Cache-Control": "no-store"})

    for module in (platform, auth, me, workspaces, mcp, connections, assistant, agents, workflows):
        app.include_router(module.router)
    app.include_router(workflows.hooks)
    app.include_router(marketplace.router)
    app.include_router(marketplace.admin)
    app.include_router(knowledge.router)
    app.include_router(productivity.router)
    app.include_router(billing.router)
    app.include_router(billing.webhook)
    app.include_router(admin.router)
    app.include_router(admin.workspace_support)
    app.include_router(analytics.router)
    app.include_router(sso.router)
    app.include_router(sso.auth_router)
    return app


def app_factory() -> FastAPI:  # uvicorn --factory omnidesk.main:app_factory
    return create_app()
