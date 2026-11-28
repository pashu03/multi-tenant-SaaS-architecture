"""Health checks, platform metadata, plans and the integration catalogue."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import select

from omnidesk import __version__
from omnidesk.api import schemas as s
from omnidesk.api.deps import AuthDep, ServicesDep, SessionDep
from omnidesk.integrations.catalog import CATALOG
from omnidesk.models import Plan

router = APIRouter(tags=["platform"])

# Module availability drives the web app's navigation. Only implemented modules are "available".
MODULES: tuple[tuple[str, str, int | None], ...] = (
    ("overview", "available", None), ("assistant", "planned", 4), ("applications", "available", None),
    ("mcp_marketplace", "planned", 3), ("mcp_servers", "available", None), ("agents", "planned", 5),
    ("workflows", "planned", 5), ("search", "planned", 6), ("tasks", "planned", 6), ("calendar", "planned", 6),
    ("knowledge", "planned", 6), ("activity", "available", None), ("executions", "available", None),
    ("analytics", "planned", 7), ("team", "available", None), ("settings", "available", None),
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
        ),
        modules=[s.ModuleOut(key=k, status=st, phase=ph) for k, st, ph in MODULES],  # type: ignore[arg-type]
    )


@router.get("/api/v1/plans", response_model=list[s.PlanOut])
async def plans(session: SessionDep) -> list[s.PlanOut]:
    rows = (await session.execute(select(Plan).where(Plan.is_public.is_(True)).order_by(Plan.sort_order))).scalars()
    return [s.PlanOut.model_validate(p) for p in rows]


@router.get("/api/v1/integrations/catalog", response_model=list[s.CatalogItemOut], tags=["integrations"])
async def catalog(auth: AuthDep, category: Annotated[str | None, Query(max_length=32)] = None,
                  q: Annotated[str | None, Query(max_length=100)] = None) -> list[s.CatalogItemOut]:
    items = [d for d in CATALOG if (not category or d.category == category)]
    if q:
        needle = q.lower()
        items = [d for d in items if needle in d.name.lower() or needle in d.description.lower()
                 or any(needle in c for c in d.capabilities)]
    return [s.CatalogItemOut(key=d.key, name=d.name, description=d.description, category=d.category,
                             auth_type=d.auth_type, capabilities=list(d.capabilities), status=d.status,
                             status_note=d.status_note, docs_url=d.docs_url, connect_via=d.connect_via)
            for d in items]
