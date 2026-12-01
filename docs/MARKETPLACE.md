# MCP Marketplace — design and API contract

A catalogue of **real, public remote MCP servers** that a workspace can install in one click. Each
install creates a normal Custom MCP Server in the workspace, so every existing control still applies:
encrypted credentials, SSRF-guarded connections, tools disabled until enabled, approvals, execution log.

Listings come from two sources:
* **curated**: shipped with OmniDesk (migration seed), each checked live against the real endpoint;
* **admin**: added by platform administrators (`users.is_platform_admin`).

Nothing is listed as working unless it was verified: every listing carries its last live
verification result, produced by OmniDesk connecting to the server through its own gateway.

## Listing

```json
{
  "id": "…", "slug": "deepwiki", "name": "DeepWiki", "publisher": "Cognition",
  "description": "Ask questions about any public GitHub repository's documentation.",
  "category": "developer", "tags": ["docs", "github"],
  "url": "https://mcp.deepwiki.com/mcp", "transport": "streamable_http",
  "auth_type": "none | bearer | api_key | oauth",
  "auth_header_name": null, "auth_help": "Create a fine-grained token at …", "docs_url": "https://…",
  "source": "curated | admin", "published": true,
  "verification": {
    "status": "verified | auth_required | failed | unverified",
    "checked_at": "…" | null, "protocol_version": "2026-07-28" | null,
    "server_info": { "name": "DeepWiki", "version": "4.0.2" } | null,
    "tools": [{ "name": "ask_wiki_question", "description": "…" }],
    "error": null | "…"
  },
  "installable": true,
  "installed_server_id": "…" | null
}
```

* `category`: `developer | docs | search | data | productivity | business | other`.
* `verification.status`:
  * `verified`: OmniDesk connected and listed the tools (no credentials needed);
  * `auth_required`: the endpoint is live and answered HTTP 401/403, so it needs the credential described in `auth_help`;
  * `failed`: unreachable or broken at the last check;
  * `unverified`: never checked.
* `installable` is false for `auth_type: oauth` (MCP OAuth isn't supported yet; shown as "Coming soon") and for `failed` listings.
* `installed_server_id`: an MCP server in this workspace with the same URL (only in the workspace endpoint).

## Workspace endpoints — `/api/v1/workspaces/{workspace_id}/marketplace`

| Method & path | Permission | Body | Success |
|---|---|---|---|
| `GET /marketplace?q=&category=` | `mcp.read` | – | `200 [Listing]` (published only; verified first, then auth_required, then the rest) |
| `POST /marketplace/{slug}/install` | `mcp.manage` | `{ "credential"?: string, "name"?: string }` | `201 { "server": McpServer, "discovery": DiscoveryResult \| null, "discovery_error": { code, message } \| null }` |

Install creates the server exactly as `POST …/mcp/servers` would (same validation, plan limit `mcp_servers`
→ `402 plan_limit`, `409 name_taken`), stores `credential` encrypted (`bearer` or `api_key` with
`auth_header_name`), then runs tool discovery. Discovered tools start **disabled**, as for any server.
Errors: `404 listing_not_found`, `409 not_installable` (OAuth / failed), `422 credential_required`
(bearer/api_key listing without `credential`), `409 already_installed` (same URL already in the workspace;
`errors[0].server_id` points to it).

## Platform admin endpoints — `/api/v1/admin/marketplace` (requires `is_platform_admin`, else `403`)

| Method & path | Body | Success |
|---|---|---|
| `GET /admin/marketplace` | – | `200 [Listing]` (all, including unpublished; `installed_server_id` null) |
| `POST /admin/marketplace` | `{ slug, name, publisher, description, category, tags?, url, transport, auth_type, auth_header_name?, auth_help?, docs_url?, published? }` | `201 Listing` (`source: admin`; URL checked by the egress policy → `422 url_not_allowed`; `409 slug_taken`) |
| `PATCH /admin/marketplace/{id}` | any of the above | `200 Listing` (changing `url`/`transport`/`auth_type` resets verification to `unverified`) |
| `DELETE /admin/marketplace/{id}` | – | `204` (installed servers in workspaces are not affected) |
| `POST /admin/marketplace/{id}/verify` | – | `200 Listing` (connects now through the gateway and stores the result) |

Operators can also run `python -m omnidesk.cli verify-marketplace` (all listings) and
`python -m omnidesk.cli make-admin <email>` (grant platform admin).
