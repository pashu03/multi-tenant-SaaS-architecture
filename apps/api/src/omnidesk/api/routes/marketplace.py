"""MCP Marketplace API.

* `/api/v1/workspaces/{workspace_id}/marketplace` — browse published listings, install one into the
  workspace (creates a normal Custom MCP Server, then discovers its tools; tools start disabled).
* `/api/v1/admin/marketplace` — platform administrators manage and verify listings.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Response
from fastapi.responses import JSONResponse
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.api import schemas as s
from omnidesk.api.deps import AuthContext, MetaDep, ServicesDep, SessionDep, VerifiedAuthDep, WorkspaceContext, require
from omnidesk.api.routes import mcp as mcp_routes
from omnidesk.core.errors import AppError, Conflict, Forbidden, NotFound, Unprocessable
from omnidesk.core.net import EgressDenied, validate_header_name
from omnidesk.marketplace.service import verify_listing
from omnidesk.models import MarketplaceListing, McpServer
from omnidesk.services import audit

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/marketplace", tags=["marketplace"])
admin = APIRouter(prefix="/api/v1/admin/marketplace", tags=["marketplace"])
Read = Annotated[WorkspaceContext, Depends(require("mcp.read"))]
Manage = Annotated[WorkspaceContext, Depends(require("mcp.manage"))]

STATUS_ORDER = {"verified": 0, "auth_required": 1, "unverified": 2, "failed": 3}


async def platform_admin(auth: VerifiedAuthDep) -> AuthContext:
    if not auth.user.is_platform_admin:
        raise Forbidden("Only platform administrators can manage the marketplace.", code="forbidden")
    return auth


Admin = Annotated[AuthContext, Depends(platform_admin)]


def _installable(listing: MarketplaceListing) -> bool:
    return listing.auth_type != "oauth" and listing.verification_status != "failed"


def _out(listing: MarketplaceListing, installed: uuid.UUID | None = None) -> s.MarketplaceListingOut:
    return s.MarketplaceListingOut(
        id=listing.id, slug=listing.slug, name=listing.name, publisher=listing.publisher,
        description=listing.description, category=listing.category, tags=list(listing.tags or []),  # type: ignore[arg-type]
        url=listing.url, transport=listing.transport, auth_type=listing.auth_type,  # type: ignore[arg-type]
        auth_header_name=listing.auth_header_name, auth_help=listing.auth_help, docs_url=listing.docs_url,
        source=listing.source, published=listing.published,  # type: ignore[arg-type]
        verification=s.MarketplaceVerificationOut(
            status=listing.verification_status,  # type: ignore[arg-type]
            checked_at=listing.verified_at, protocol_version=listing.protocol_version,
            server_info=listing.server_info,
            tools=[s.MarketplaceToolOut(**t) for t in listing.verified_tools or []], error=listing.last_error),
        installable=_installable(listing), installed_server_id=installed)


def _sorted(listings: list[MarketplaceListing]) -> list[MarketplaceListing]:
    return sorted(listings, key=lambda li: (li.auth_type == "oauth", STATUS_ORDER.get(li.verification_status, 9),
                                            li.name.lower()))


# ---- workspace ------------------------------------------------------------------------
@router.get("", response_model=list[s.MarketplaceListingOut])
async def browse(ctx: Read, session: SessionDep, q: str | None = None,
                 category: str | None = None) -> list[s.MarketplaceListingOut]:
    stmt = select(MarketplaceListing).where(MarketplaceListing.published.is_(True))
    if category:
        stmt = stmt.where(MarketplaceListing.category == category[:20])
    if q:
        needle = f"%{q.strip()[:100]}%"
        stmt = stmt.where(or_(MarketplaceListing.name.ilike(needle), MarketplaceListing.description.ilike(needle),
                              MarketplaceListing.publisher.ilike(needle)))
    listings = list((await session.execute(stmt)).scalars())
    installed = {url: sid for sid, url in (await session.execute(select(McpServer.id, McpServer.url))).all()}
    return [_out(li, installed.get(li.url)) for li in _sorted(listings)]


@router.post("/{slug}/install", status_code=201, response_model=s.MarketplaceInstallOut)
async def install(slug: str, body: s.MarketplaceInstallIn, ctx: Manage, services: ServicesDep,
                  session: SessionDep, meta: MetaDep) -> Any:
    listing = (await session.execute(select(MarketplaceListing).where(
        MarketplaceListing.slug == slug, MarketplaceListing.published.is_(True)))).scalar_one_or_none()
    if listing is None:
        raise NotFound("Marketplace listing not found.", code="listing_not_found")
    if not _installable(listing):
        reason = ("This server needs OAuth sign-in, which OmniDesk doesn't support for MCP servers yet."
                  if listing.auth_type == "oauth" else "This server failed its last check.")
        raise Conflict(reason, code="not_installable")
    existing = (await session.execute(select(McpServer.id).where(McpServer.url == listing.url))).scalar_one_or_none()
    if existing is not None:
        raise Conflict("This server is already installed in the workspace.", code="already_installed",
                       errors=[{"loc": ["url"], "msg": "already installed", "server_id": str(existing)}])
    auth: Any = s.AuthNone(type="none")
    if listing.auth_type in ("bearer", "api_key"):
        if not body.credential:
            raise Unprocessable("This server needs a credential.", code="credential_required",
                                errors=[{"loc": ["body", "credential"], "msg": "required"}])
        auth = (s.AuthBearer(type="bearer", token=body.credential) if listing.auth_type == "bearer" else
                s.AuthApiKey(type="api_key", header_name=listing.auth_header_name or "X-API-Key",
                             api_key=body.credential))
    create = s.McpServerCreateIn(name=body.name or listing.name, description=listing.description, url=listing.url,
                                 transport=listing.transport, auth=auth)  # type: ignore[arg-type]
    server = await mcp_routes.create_server(create, ctx, services, session, meta)
    await audit.record(session, "marketplace.installed", workspace_id=ctx.workspace_id, actor_user_id=ctx.user.id,
                       target_type="mcp_server", target_id=server.id, metadata={"listing": listing.slug}, meta=meta)
    await session.commit()  # the server exists even if discovery below fails
    discovery, error = None, None
    try:
        discovery = await mcp_routes.discover_server(server.id, ctx, services, session, meta)
    except AppError as err:
        error = s.GatewayErrorOut(code=err.code, message=err.detail)
    refreshed = await mcp_routes.get_server(server.id, ctx, session)
    out = s.MarketplaceInstallOut(server=refreshed, discovery=discovery, discovery_error=error)
    return JSONResponse(out.model_dump(mode="json"), status_code=201)


# ---- platform admin -----------------------------------------------------------------------
async def _admin_get(session: AsyncSession, listing_id: uuid.UUID) -> MarketplaceListing:
    listing = await session.get(MarketplaceListing, listing_id)
    if listing is None:
        raise NotFound("Marketplace listing not found.", code="listing_not_found")
    return listing


async def _check(services: ServicesDep, url: str | None, header: str | None) -> None:
    if url is not None:
        try:
            await services.egress.check_url(url)
        except EgressDenied as exc:
            raise Unprocessable(f"This URL is not allowed: {exc.reason}.", code="url_not_allowed",
                                errors=[{"loc": ["body", "url"], "msg": exc.reason}]) from exc
    if header:
        try:
            validate_header_name(header)
        except ValueError as exc:
            raise Unprocessable(str(exc), code="header_not_allowed",
                                errors=[{"loc": ["body", "auth_header_name"], "msg": str(exc)}]) from exc


async def _save(session: AsyncSession, listing: MarketplaceListing) -> None:
    try:
        async with session.begin_nested():
            await session.flush()
    except IntegrityError as exc:
        raise Conflict("A listing with this slug already exists.", code="slug_taken",
                       errors=[{"loc": ["body", "slug"], "msg": "taken"}]) from exc


@admin.get("", response_model=list[s.MarketplaceListingOut])
async def admin_list(auth: Admin, session: SessionDep) -> list[s.MarketplaceListingOut]:
    return [_out(li) for li in _sorted(list((await session.execute(select(MarketplaceListing))).scalars()))]


@admin.post("", status_code=201, response_model=s.MarketplaceListingOut)
async def admin_create(body: s.MarketplaceListingIn, auth: Admin, services: ServicesDep, session: SessionDep,
                       meta: MetaDep) -> s.MarketplaceListingOut:
    await _check(services, body.url, body.auth_header_name if body.auth_type == "api_key" else None)
    listing = MarketplaceListing(**body.model_dump(), source="admin", verification_status="unverified",
                                 verified_tools=[], created_by=auth.user.id)
    session.add(listing)
    await _save(session, listing)
    await audit.record(session, "marketplace.listing_created", actor_user_id=auth.user.id,
                       target_type="marketplace_listing", target_id=listing.id, metadata={"slug": listing.slug},
                       meta=meta)
    return _out(listing)


@admin.patch("/{listing_id}", response_model=s.MarketplaceListingOut)
async def admin_update(listing_id: uuid.UUID, body: s.MarketplaceListingUpdateIn, auth: Admin,
                       services: ServicesDep, session: SessionDep, meta: MetaDep) -> s.MarketplaceListingOut:
    listing = await _admin_get(session, listing_id)
    changes = body.model_dump(exclude_unset=True)
    await _check(services, changes.get("url"), changes.get("auth_header_name"))
    endpoint_changed = any(key in changes and changes[key] is not None and changes[key] != getattr(listing, key)
                           for key in ("url", "transport", "auth_type"))
    for key, value in changes.items():
        if value is None and key not in ("auth_header_name", "auth_help", "docs_url"):
            continue
        setattr(listing, key, value)
    if endpoint_changed:  # what was verified no longer applies
        listing.verification_status, listing.verified_at, listing.last_error = "unverified", None, None
        listing.verified_tools, listing.server_info, listing.protocol_version = [], None, None
    await _save(session, listing)
    await audit.record(session, "marketplace.listing_updated", actor_user_id=auth.user.id,
                       target_type="marketplace_listing", target_id=listing.id,
                       metadata={"slug": listing.slug, "fields": sorted(changes)}, meta=meta)
    return _out(listing)


@admin.delete("/{listing_id}", status_code=204)
async def admin_delete(listing_id: uuid.UUID, auth: Admin, session: SessionDep, meta: MetaDep) -> Response:
    listing = await _admin_get(session, listing_id)
    await audit.record(session, "marketplace.listing_deleted", actor_user_id=auth.user.id,
                       target_type="marketplace_listing", target_id=listing.id, metadata={"slug": listing.slug},
                       meta=meta)
    await session.delete(listing)
    return Response(status_code=204)


@admin.post("/{listing_id}/verify", response_model=s.MarketplaceListingOut)
async def admin_verify(listing_id: uuid.UUID, auth: Admin, services: ServicesDep, session: SessionDep,
                       meta: MetaDep) -> s.MarketplaceListingOut:
    listing = await _admin_get(session, listing_id)
    await session.commit()  # no transaction held while connecting to the server
    await verify_listing(services.mcp.client, listing)
    await audit.record(session, "marketplace.listing_verified", actor_user_id=auth.user.id,
                       target_type="marketplace_listing", target_id=listing.id,
                       metadata={"slug": listing.slug, "status": listing.verification_status}, meta=meta)
    return _out(listing)
