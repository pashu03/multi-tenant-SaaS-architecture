"""FastAPI application factory."""

from __future__ import annotations

import asyncio
import contextlib
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

import httpx
import structlog
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from omnidesk import __version__
from omnidesk.api.routes import (
    agents,
    assistant,
    auth,
    connections,
    marketplace,
    mcp,
    me,
    platform,
    workflows,
    workspaces,
)
from omnidesk.api.state import Services, build_services
from omnidesk.core.config import Settings, get_settings
from omnidesk.core.errors import install_error_handlers
from omnidesk.core.logging import configure_logging
from omnidesk.services.oauth import build_providers

log = structlog.get_logger(__name__)

API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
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
        app.state.oauth_http = httpx.AsyncClient(timeout=10, follow_redirects=False)
        app.state.oauth_providers = build_providers(settings, app.state.oauth_http)
        log.info("startup", version=__version__, env=settings.app_env,
                 limiter=app.state.services.limiter.backend)
        runner: asyncio.Task[None] | None = None
        if settings.workflow_runner_enabled and settings.app_env != "test":
            runner = asyncio.create_task(app.state.services.workflows.run_forever(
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

    app = FastAPI(
        title="OmniDesk AI API", version=__version__, lifespan=lifespan,
        openapi_url="/api/openapi.json", docs_url="/api/docs", redoc_url=None,
        description="Multi-tenant AI workspace platform: identity, workspaces and the MCP Gateway.",
    )
    app.state.trust_proxy = settings.is_production
    install_error_handlers(app)

    if settings.cors_origins:
        app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True,
                           allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
                           allow_headers=["Content-Type", "X-CSRF-Token", "Authorization"])

    @app.middleware("http")
    async def security_headers(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex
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
        response.headers.setdefault("Cache-Control", "no-store")
        if settings.cookie_secure:
            response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains"
        return response

    for module in (platform, auth, me, workspaces, mcp, connections, assistant, agents, workflows):
        app.include_router(module.router)
    app.include_router(workflows.hooks)
    app.include_router(marketplace.router)
    app.include_router(marketplace.admin)
    return app


def app_factory() -> FastAPI:  # uvicorn --factory omnidesk.main:app_factory
    return create_app()
