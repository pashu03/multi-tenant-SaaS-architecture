"""Health checks, platform metadata, plans and the integration catalogue."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import select

from omnidesk import __version__
from omnidesk.api import schemas as s
from omnidesk.api.deps import AuthDep, ServicesDep, SessionDep
from omnidesk.integrations.base import REGISTRY
from omnidesk.integrations.catalog import CATALOG, PRIORITY
from omnidesk.integrations.oauth import SETUP_HINTS
from omnidesk.models import Plan

router = APIRouter(tags=["platform"])

# Module availability drives the web app's navigation. Only implemented modules are "available".
MODULES: tuple[tuple[str, str, int | None], ...] = (
    ("overview", "available", None), ("assistant", "available", None), ("applications", "available", None),
    ("mcp_marketplace", "available", None), ("mcp_servers", "available", None), ("agents", "available", None),
    ("workflows", "available", None), ("search", "available", None), ("tasks", "available", None),
    ("calendar", "available", None),
    ("knowledge", "available", None), ("activity", "available", None), ("executions", "available", None),
    ("analytics", "available", None), ("team", "available", None), ("settings", "available", None),
    ("billing", "available", None), ("help", "available", None),
)


@router.get("/healthz", include_in_schema=False)
async def healthz() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/readyz", include_in_schema=False)
async def readyz(services: ServicesDep) -> JSONResponse:
    checks: dict[str, str] = {}
    try:
        await services.db.ping()
        checks["database"] = "ok"
    except Exception:
        checks["database"] = "error"
    try:
        await services.limiter.ping()
        checks["redis"] = "ok" if services.limiter.backend == "redis" else "not_configured (in-memory limiter)"
    except Exception:
        checks["redis"] = "error"
    healthy = all(v == "ok" or v.startswith("not_configured") for v in checks.values())
    return JSONResponse({"status": "ok" if healthy else "degraded", "checks": checks},
                        status_code=200 if healthy else 503)


@router.get("/api/v1/meta", response_model=s.MetaOut)
async def meta(request: Request, services: ServicesDep) -> s.MetaOut:
    providers = request.app.state.oauth_providers
    settings = services.settings
    return s.MetaOut(
        name=settings.app_name, version=__version__, environment=settings.app_env,
        features=s.FeaturesOut(
            email_verification_required=settings.auth_require_email_verification,
            oauth_providers=[s.OAuthProviderOut(id=p.id, name=p.name) for p in providers.values()],
            registration_open=settings.registration_open,
            assistant_enabled=services.assistant.enabled,
            email_delivery=settings.email_mode,
            mock_inbox_url=settings.mock_inbox_url if settings.email_mode == "mock" else None,
        ),
        modules=[s.ModuleOut(key=k, status=st, phase=ph) for k, st, ph in MODULES],  # type: ignore[arg-type]
    )


@router.get("/api/v1/plans", response_model=list[s.PlanOut])
async def plans(session: SessionDep) -> list[s.PlanOut]:
    rows = (await session.execute(select(Plan).where(Plan.is_public.is_(True)).order_by(Plan.sort_order))).scalars()
    return [s.PlanOut.model_validate(p) for p in rows]


@router.get("/api/v1/integrations/catalog", response_model=list[s.CatalogItemOut], tags=["integrations"])
async def catalog(auth: AuthDep, services: ServicesDep, category: Annotated[str | None, Query(max_length=32)] = None,
                  q: Annotated[str | None, Query(max_length=100)] = None) -> list[s.CatalogItemOut]:
    items = [d for d in CATALOG if (not category or d.category == category)]
    if q:
        needle = q.lower()
        items = [d for d in items if needle in d.name.lower() or needle in d.description.lower()
                 or any(needle in c for c in d.capabilities)]
    out = []
    for d in items:
        connector = REGISTRY.get(d.key)
        configured = connector is not None and services.connections.is_configured(connector)
        provider = connector.oauth_provider if connector else None
        out.append(s.CatalogItemOut(
            key=d.key, name=d.name, description=d.description, category=d.category, auth_type=d.auth_type,
            capabilities=list(d.capabilities), status=d.status, status_note=d.status_note, docs_url=d.docs_url,
            connect_via=d.connect_via, priority=d.key in PRIORITY, connectable=configured,
            setup_hint=SETUP_HINTS.get(provider) if connector and not configured and provider else None))
    return out
