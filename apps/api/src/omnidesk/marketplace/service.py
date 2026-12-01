"""Live verification of marketplace listings through OmniDesk's own MCP gateway client."""

from __future__ import annotations

import structlog
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from omnidesk.core.security import utcnow
from omnidesk.mcp.client import Endpoint, GatewayError, McpGatewayClient
from omnidesk.models import MarketplaceListing

log = structlog.get_logger(__name__)


async def verify_listing(client: McpGatewayClient, listing: MarketplaceListing) -> None:
    """Connect to the listing's endpoint without credentials and record what was observed.

    * tools listed            -> verified
    * HTTP 401/403            -> auth_required (the endpoint is live and needs the described credential)
    * anything else failing   -> failed (with the error)
    """
    endpoint = Endpoint(url=listing.url, transport=listing.transport, headers={}, timeout_seconds=25)
    listing.verified_at = utcnow()
    try:
        discovery = await client.discover(endpoint, {"tools": True, "resources": False, "prompts": False})
    except GatewayError as err:
        listing.verified_tools, listing.server_info, listing.protocol_version = [], None, None
        if err.code == "auth_failed":
            listing.verification_status, listing.last_error = "auth_required", None
        else:
            listing.verification_status, listing.last_error = "failed", f"{err.code}: {err.message}"[:500]
        log.info("marketplace_verified", slug=listing.slug, status=listing.verification_status)
        return
    listing.verification_status, listing.last_error = "verified", None
    listing.protocol_version = discovery.probe.protocol_version
    info = discovery.probe.server_info or {}
    listing.server_info = {"name": info.get("name"), "version": info.get("version")}
    listing.verified_tools = [{"name": str(t.get("name"))[:128], "description": (t.get("description") or "")[:300]}
                              for t in discovery.tools[:100]]
    log.info("marketplace_verified", slug=listing.slug, status="verified", tools=len(listing.verified_tools))


async def verify_all(session: AsyncSession, client: McpGatewayClient) -> dict[str, str]:
    listings = (await session.execute(select(MarketplaceListing).order_by(MarketplaceListing.slug))).scalars().all()
    results: dict[str, str] = {}
    for listing in listings:
        await verify_listing(client, listing)
        await session.commit()
        results[listing.slug] = listing.verification_status
    return results
