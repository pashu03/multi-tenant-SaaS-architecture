# OmniDesk AI — API Contract (v1)

Status: **Phase 1 (Foundation) + Phase 2 (MCP Gateway)**. The live, machine-readable
contract is served by the API at `/api/docs` (Swagger UI) and `/api/openapi.json`.
This document is the human-readable reference and the source of truth for the web app.

## Conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1` (the web app proxies `/api/*` to the API, so the browser stays same-origin) |
| Format | JSON, UTF-8, `snake_case` keys, UTC ISO-8601 timestamps (`2026-11-28T10:15:00Z`) |
| IDs | UUID strings (time-ordered UUIDv7) |
| Tenancy | Every tenant resource lives under `/api/v1/workspaces/{workspace_id}/…`. The API validates membership + permission on **every** request; the ID in the URL is never trusted on its own. |
| Pagination | Cursor based: `?limit=25&cursor=<opaque>` → `{ "items": [...], "next_cursor": "…" \| null }` (max `limit` = 100) |
| Errors | RFC 9457 `application/problem+json`: `{ "type", "title", "status", "detail", "code", "errors"? }`. `code` is stable and machine-readable (e.g. `invalid_credentials`). `errors` holds field errors for 422: `[{ "loc": ["body","email"], "msg": "…" }]`. Request-shape validation failures use `code: "validation_error"`. A few codes are reused across endpoints with endpoint-specific meaning (e.g. `personal_workspace`), so clients should show `detail` for those |
| Non-members | Any `/workspaces/{workspace_id}/…` route returns `404 code=workspace_not_found` when the caller is not a member (never 403, so workspace existence is not revealed) |
| Rate limits | 429 with `Retry-After` header and `code: "rate_limited"` |

### Authentication & CSRF

Browser sessions use cookies set by the API:

| Cookie | Purpose | Flags |
|---|---|---|
| `od_at` | Access token (JWT, 15 min) | `HttpOnly; SameSite=Lax; Path=/; Secure` (prod) |
| `od_rt` | Refresh token (opaque, rotating, 30 days) | `HttpOnly; SameSite=Lax; Path=/api/v1/auth; Secure` (prod) |
| `od_csrf` | CSRF double-submit token | readable by JS; `SameSite=Lax; Path=/` |

* Every unsafe request (`POST/PUT/PATCH/DELETE`) authenticated **by cookie** must send header
  `X-CSRF-Token: <value of od_csrf cookie>`; otherwise `403 code=csrf_failed`.
* API clients may instead send `Authorization: Bearer <access token>` (no CSRF needed).
* When the access token expires, calls return `401 code=token_expired`; the client calls
  `POST /auth/refresh` once and retries. `401 code=not_authenticated` means log in again.

### Roles & permissions (deterministic, enforced in the backend)

| Permission | owner | admin | member | viewer |
|---|:-:|:-:|:-:|:-:|
| `workspace.read` | ✓ | ✓ | ✓ | ✓ |
| `workspace.update` | ✓ | ✓ | | |
| `workspace.delete` | ✓ | | | |
| `members.read` | ✓ | ✓ | ✓ | ✓ |
| `members.invite` | ✓ | ✓ | | |
| `members.manage` | ✓ | ✓ | | |
| `integrations.read` | ✓ | ✓ | ✓ | ✓ |
| `mcp.read` | ✓ | ✓ | ✓ | ✓ |
| `mcp.manage` | ✓ | ✓ | | |
| `mcp.execute` | ✓ | ✓ | ✓ | |
| `mcp.approve` | ✓ | ✓ | | |
| `audit.read` | ✓ | ✓ | | |
| `billing.read` | ✓ | ✓ | | |
| `billing.manage` | ✓ | | | |

Admins cannot change or remove the owner, and cannot grant `owner`.

---

## Platform

### `GET /api/v1/meta` (public)
```json
{
  "name": "OmniDesk AI",
  "version": "0.2.0",
  "environment": "development",
  "features": {
    "email_verification_required": true,
    "oauth_providers": [{ "id": "google", "name": "Google" }, { "id": "github", "name": "GitHub" }],
    "registration_open": true
  },
  "modules": [
    { "key": "overview", "status": "available" },
    { "key": "mcp_servers", "status": "available" },
    { "key": "applications", "status": "available" },
    { "key": "assistant", "status": "planned", "phase": 4 }
  ]
}
```
Module keys: `overview, assistant, applications, mcp_marketplace, mcp_servers, agents, workflows, search, tasks, calendar, knowledge, activity, executions, analytics, team, settings, billing, help`. Status: `available | planned`. `phase` is the roadmap phase for `planned` modules and `null` for `available` ones.
Only providers with configured credentials appear in `oauth_providers`.

### `GET /api/v1/plans` (public)
```json
[{
  "key": "free", "name": "Free", "description": "…", "price_monthly_cents": 0, "currency": "usd",
  "is_public": true, "sort_order": 0,
  "limits": { "workspaces": 1, "members_per_workspace": 1, "mcp_servers": 1, "connected_apps": 3,
              "ai_credits_monthly": 100, "workflow_runs_monthly": 100, "tool_executions_daily": 200 },
  "features": ["personal_workspace", "basic_dashboard", "custom_mcp_servers"]
}]
```
A limit of `null` means unlimited. Prices are display-only until billing (Phase 7) is live.

### `GET /healthz` → `{ "status": "ok" }` · `GET /readyz` → `{ "status": "ok", "checks": { "database": "ok", "redis": "ok" } }` (503 if a check fails)

---

## Auth — `/api/v1/auth`

`User` object (returned by many endpoints):
```json
{ "id": "…", "email": "ada@example.com", "full_name": "Ada Lovelace", "avatar_url": null,
  "email_verified": true, "timezone": "UTC", "locale": "en", "is_platform_admin": false,
  "has_password": true, "oauth_providers": ["github"], "created_at": "…" }
```

| Method & path | Body | Success | Notable errors |
|---|---|---|---|
| `POST /register` | `{ email, password, full_name }` | `201 { "status": "verification_required" }` (or `{ "status": "authenticated", "user" }` + cookies when verification is disabled) | 409 `email_taken`, 422 `weak_password`, 403 `registration_closed`, 429 |
| `POST /verify-email` | `{ token }` | `200 { user }` + session cookies | 400 `invalid_token` |
| `POST /resend-verification` | `{ email }` | `202` (always; no account enumeration) | 429 |
| `POST /login` | `{ email, password }` | `200 { user }` + cookies | 401 `invalid_credentials`, 403 `email_not_verified`, 429 |
| `POST /refresh` | – (uses `od_rt`) | `200 { user }` + rotated cookies | 401 `not_authenticated` (reuse of a rotated token revokes the whole session family) |
| `POST /logout` | – | `204`, cookies cleared | |
| `POST /forgot-password` | `{ email }` | `202` (always) | 429 |
| `POST /reset-password` | `{ token, password }` | `204` (all sessions revoked) | 400 `invalid_token`, 422 `weak_password` |
| `GET /oauth/{provider}/authorize?redirect_to=/w/...` | – | `302` to provider | 404 `provider_not_configured` |
| `GET /oauth/{provider}/callback` | – | `302` to `redirect_to` (or `/login?error=<code>`) | `error` codes: `oauth_denied, oauth_state_invalid, oauth_exchange_failed, oauth_invalid_token, oauth_profile_failed, oauth_email_unverified, registration_closed, account_disabled, provider_not_configured` |

Password policy: 8–128 chars (any symbols allowed, e.g. `* + ! @ #`), not all one character class, not containing the email local part.
OAuth uses `state` + PKCE (S256) + `nonce` (OIDC) held in a signed, HttpOnly, 10-minute cookie.
OAuth accounts link to an existing user only when the provider asserts a **verified** email.

## Current user — `/api/v1/me`

| Method & path | Body | Success |
|---|---|---|
| `GET /me` | – | `200 User` |
| `PATCH /me` | `{ full_name?, timezone?, locale?, avatar_url? }` | `200 User` |
| `POST /me/change-password` | `{ current_password?, new_password }` (`current_password` required when the user has one) | `204` (other sessions revoked); 403 `invalid_credentials`, 422 `weak_password` |
| `GET /me/sessions` | – | `200 [{ id, created_at, last_used_at, ip_address, user_agent, current }]` |
| `DELETE /me/sessions/{session_id}` | – | `204` |
| `GET /me/export` | – | `200` JSON attachment with the user's profile, memberships, and owned workspace data (credentials excluded) |
| `DELETE /me` | `{ confirm: "DELETE", password? }` | `204` — 403 `invalid_credentials`; 409 `ownership_transfer_required` if the user is the only owner of a team workspace that has other members |

## Workspaces — `/api/v1/workspaces`

`Workspace` object:
```json
{ "id": "…", "name": "Ada's Workspace", "slug": "ada-a1b2", "type": "personal", "role": "owner",
  "plan": { "key": "free", "name": "Free" }, "member_count": 1, "created_at": "…" }
```
`WorkspaceDetail` = `Workspace` + `{ "permissions": ["workspace.read", …], "limits": { …plan limits }, "features": [...] , "usage": { "mcp_servers": 1, "members": 1 } }`

| Method & path | Permission | Body | Success |
|---|---|---|---|
| `GET /workspaces` | (member of) | – | `200 [Workspace]` |
| `POST /workspaces` | (any verified user, subject to plan limit) | `{ name }` | `201 WorkspaceDetail` (type `team`, caller is owner) |
| `GET /workspaces/{id}` | `workspace.read` | – | `200 WorkspaceDetail` |
| `PATCH /workspaces/{id}` | `workspace.update` | `{ name?, slug? }` (slug: 3–48 chars, `^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$`) | `200 WorkspaceDetail` (409 `slug_taken`) |
| `DELETE /workspaces/{id}` | `workspace.delete` | `{ confirm: "<slug>" }` | `204` (personal workspaces cannot be deleted: 409 `personal_workspace`; wrong confirmation: 422 `confirmation_mismatch`) |
| `GET /workspaces/{id}/overview` | `workspace.read` | – | `200 Overview` (below) |
| `GET /workspaces/{id}/members` | `members.read` | – | `200 [{ user_id, email, full_name, avatar_url, role, joined_at }]` |
| `PATCH /workspaces/{id}/members/{user_id}` | `members.manage` | `{ role }` | `200 Member` |
| `DELETE /workspaces/{id}/members/{user_id}` | `members.manage` (or self, to leave) | – | `204` (409 `last_owner`) |
| `GET /workspaces/{id}/invitations` | `members.invite` | – | `200 [{ id, email, role, invited_by, expires_at, created_at }]` |
| `POST /workspaces/{id}/invitations` | `members.invite` | `{ email, role }` (`admin \| member \| viewer`; only owners may invite admins) | `201 Invitation` (409 `already_member`, 409 `personal_workspace` — invitations need a team workspace, 402 `plan_limit`, 403 `forbidden`) |
| `DELETE /workspaces/{id}/invitations/{inv_id}` | `members.invite` | – | `204` |
| `GET /workspaces/{id}/audit-logs?limit&cursor&action` | `audit.read` | – | `200 Page<AuditLog>` |
| `GET /invitations/{token}` | (public) | – | `200 { workspace_name, inviter_name, email, role, expires_at }` (404 `invitation_not_found`) |
| `POST /invitations/{token}/accept` | (authenticated, email must match) | – | `200 Workspace` (403 `invitation_email_mismatch`) |

`AuditLog`: `{ id, action, actor: { id, email, full_name } | null, actor_type, target_type, target_id, metadata, ip_address, created_at }`.

`Overview` (real data only — never fabricated):
```json
{
  "mcp": { "servers": 2, "healthy": 1, "unhealthy": 1, "tools_total": 14, "tools_enabled": 6, "tools_needing_review": 1 },
  "executions": { "last_24h": 12, "failed_24h": 1, "pending_approvals": 2 },
  "recent_executions": [ Execution ],
  "recent_activity": [ AuditLog ],
  "members": 3,
  "plan": { "key": "free", "name": "Free" },
  "usage": { "tool_executions_today": 12 }
}
```

## Integration catalog — `/api/v1/integrations`

### `GET /integrations/catalog?category=&q=` (authenticated)
```json
[{
  "key": "github", "name": "GitHub", "description": "…", "category": "developer",
  "auth_type": "oauth2", "capabilities": ["repositories", "issues", "pull_requests"],
  "status": "in_development", "status_note": "Planned for Phase 3", "docs_url": "https://docs.github.com/…",
  "connect_via": "native"
}]
```
`category`: `communication | developer | productivity | marketing | data | business | custom`.
`status`: `available | requires_approval | in_development | unsupported` — never inflated.
`connect_via`: `native` (first-party connector) or `mcp` (connect through a custom MCP server).

## AI assistant — `/api/v1/workspaces/{workspace_id}/assistant`

Conversations are personal: other members get 404. Any member can chat (`workspace.read`); the tools
offered depend on the person's permissions and their own app connections.

| Method & path | Body | Response / errors |
|---|---|---|
| `GET /status` | — | `{ enabled, model, credits_used, credits_limit, tools: [{ name, title, source, needs_approval }] }` |
| `GET /conversations` · `POST /conversations` | — | `Conversation[]` · 201 `Conversation` |
| `GET /conversations/{id}` | — | `Conversation` + `messages: [{ id, role, parts: [{ type: "text", text } \| { type: "tool_call", title, source, arguments, status, error, execution }] }]` |
| `PATCH /conversations/{id}` · `DELETE /conversations/{id}` | `{ title }` · — | `Conversation` · 204 |
| `POST /conversations/{id}/messages` | `{ text }` | `text/event-stream`; 409 `assistant_busy`, `approval_pending`; 503 `assistant_not_configured` |
| `POST /conversations/{id}/continue` | — | `text/event-stream` once every pending action is decided; 409 `approval_pending`, `not_pending` |

Stream events: `text {delta}`, `tool_call {tool_use_id, name, title, source, arguments}`,
`tool_result {tool_use_id, status, execution_id?, error?}`, `approval_required {executions}`,
`error {code, message}` (`ai_credit_limit`, `ai_rate_limited`, `ai_unavailable`, `ai_refused`,
`ai_too_many_steps`, `assistant_not_configured`), and finally `done {status: "idle" | "awaiting_approval"}`.
Assistant tool calls are ordinary executions with `source: "assistant"`, approved through
`/mcp/executions/{id}/approve`.

## AI agents — `/api/v1/workspaces/{workspace_id}/agents`

Private agents are visible to their creator; `visibility: "workspace"` shares them. Creating needs
`agents.create` (members and up); editing/deleting needs to be the creator or an owner/admin.

| Method & path | Body | Response / errors |
|---|---|---|
| `GET /agents/tool-options` | — | Tools *you* could give an agent: `[{ key, title, app, description, read_only, needs_approval }]` |
| `GET /agents` · `POST /agents` | `{ name, description, instructions, tools: ["app:gmail/search_emails", "mcp:demo/add"], approval_mode: "policy" \| "always" \| "read_only", max_steps: 1–20, visibility: "private" \| "workspace" }` | `Agent[]` · 201 `Agent` (`missing_tools` = keys you can't use yet, `can_edit`, `run_count`) |
| `GET/PATCH/DELETE /agents/{id}` | partial body | `Agent` · 204; 403 when not creator/admin; 404 for others' private agents |
| `GET /agents/{id}/runs` | — | Your runs (`Conversation[]`) |
| `POST /agents/{id}/runs` | `{ text }` | `text/event-stream`: first `run {conversation_id}`, then the assistant events; `agent_step_limit` / `agent_unavailable` errors |

Follow-ups, approvals and `continue` for a run use the assistant conversation endpoints with the run's
`conversation_id`. Agent tool calls are executions with `source: "agent"`.

## App connections — `/api/v1/workspaces/{workspace_id}/connections`

A connection links one person's account at a third-party app to a workspace. It is personal: only
its owner can run its actions, change their policies, test it or see and confirm its executions.
Owners/admins (`integrations.manage`) can remove anyone's connection. Members connect with
`integrations.connect`; viewers cannot connect.

| Method & path | Body | Response / errors |
|---|---|---|
| `GET /connections` | — | `Connection[]` for the workspace (`is_mine`, `owner`; `last_error` only on your own) |
| `POST /connections/{connector}/authorize` | — | `{ authorization_url }` and a signed `od_connect` cookie; 409 `connector_not_configured`, `token_required` |
| `GET /api/v1/connections/oauth/{provider}/callback` | (provider redirect) | 302 to `/w/{id}/applications?connected={connector}` or `?connect_error={code}&connector=` (`oauth_denied`, `oauth_state_invalid`, `missing_permissions`, `plan_limit`, `forbidden`, `provider_error`) |
| `POST /connections/{connector}/token` | `{ token }` | 201 `Connection` (token-based apps, e.g. Telegram); 422 `invalid_token`, 402 `plan_limit`, 409 `oauth_required` |
| `GET /connections/{id}` · `DELETE /connections/{id}` | — | `Connection` · 204 (revokes at the provider, deletes the encrypted token); 403 for others' connections without `integrations.manage` |
| `POST /connections/{id}/test` | — | `{ ok, connection, error? }` (owner only) |
| `GET /connections/{id}/tools` | — | `McpTool[]` with `connection_id` set and `server_id: null` |
| `PATCH /connections/{id}/tools/{tool_id}` | `{ enabled?, policy? }` | `McpTool` (owner only, 403 `connection_not_owned`) |
| `POST /connections/{id}/tools/{tool_id}/execute` | `{ arguments }` | 200 `Execution` or 202 awaiting the owner's confirmation; 409 `connection_expired`, `tool_disabled`, `tool_denied`; 422 `invalid_arguments` |

Executions of app actions appear in `/mcp/executions` (with `connection_id`) **only for the person who
ran them**, and only that person can approve or reject them. Provider failures are reported as
execution errors: `auth_failed` (connection becomes `expired`), `permission_denied`, `rate_limited`
(message includes the retry delay), `not_found`, `provider_rejected`, `provider_error`, `timeout`.

`Connection`: `{ id, connector_key, connector_name, slug, account_label, scopes, status: "active" | "expired" | "error", last_error, last_used_at, created_at, owner, is_mine, tool_count, enabled_tool_count }`.

The catalog (`GET /integrations/catalog`) adds `priority` (the seven priority apps, listed first),
`connectable` (implemented natively and configured on this server) and `setup_hint`.

## MCP Gateway — `/api/v1/workspaces/{workspace_id}/mcp`

### `McpServer`
```json
{
  "id": "…", "name": "Acme Tools", "slug": "acme_tools", "description": "…",
  "url": "https://mcp.acme.dev/mcp", "transport": "streamable_http",
  "auth_type": "bearer", "has_credential": true, "credential_hint": "••••9f2c",
  "custom_header_names": ["X-Team"], "timeout_seconds": 30,
  "enabled": true,
  "enabled_capabilities": { "tools": true, "resources": true, "prompts": true },
  "status": "healthy", "last_checked_at": "…", "last_error": null, "consecutive_failures": 0,
  "protocol_version": "2025-06-18", "server_info": { "name": "acme", "version": "1.2.0" },
  "capabilities": { "tools": {}, "resources": {} },
  "tool_count": 9, "enabled_tool_count": 4, "tools_needing_review": 0,
  "created_at": "…", "updated_at": "…"
}
```
`transport`: `streamable_http | sse`. `auth_type`: `none | bearer | api_key` (`oauth` is planned).
`status`: `unknown | healthy | degraded | unhealthy | disconnected`.

### Create / update body
```json
{
  "name": "Acme Tools", "description": "optional", "url": "https://mcp.acme.dev/mcp",
  "transport": "streamable_http",
  "auth": { "type": "none" }
        | { "type": "bearer", "token": "…" }
        | { "type": "api_key", "header_name": "X-API-Key", "api_key": "…" },
  "custom_headers": { "X-Team": "platform" },
  "timeout_seconds": 30,
  "enabled_capabilities": { "tools": true, "resources": true, "prompts": true }
}
```
On `PATCH`, every field is optional; omit `auth` to keep the stored credential, and omit
`custom_headers` to keep the stored headers. Credentials are write-only and never returned.
URL rules: `https` only (plain `http` and private hosts only when the operator enables the dev flags),
no embedded credentials, and the host must not resolve to private, loopback, link-local, or cloud-metadata addresses.
Violations return `422 code=url_not_allowed`. Header names in `Host, Cookie, Authorization, Proxy-*, X-Forwarded-*, Content-Length, Transfer-Encoding, Connection, Mcp-Session-Id` are rejected: `422 code=header_not_allowed`.

| Method & path | Permission | Success |
|---|---|---|
| `GET /mcp/servers` | `mcp.read` | `200 [McpServer]` |
| `POST /mcp/servers` | `mcp.manage` | `201 McpServer` (402 `plan_limit`, 409 `name_taken`) |
| `GET /mcp/servers/{server_id}` | `mcp.read` | `200 McpServer` |
| `PATCH /mcp/servers/{server_id}` | `mcp.manage` | `200 McpServer` |
| `DELETE /mcp/servers/{server_id}` | `mcp.manage` | `204` (tools and credentials deleted; execution logs retained) |
| `POST /mcp/servers/{server_id}/test` | `mcp.manage` | `200 TestResult` |
| `POST /mcp/servers/{server_id}/discover` | `mcp.manage` | `200 DiscoveryResult` |
| `POST /mcp/servers/{server_id}/disconnect` | `mcp.manage` | `200 McpServer` (`enabled=false, status=disconnected`) |
| `POST /mcp/servers/{server_id}/reconnect` | `mcp.manage` | `200 McpServer` (re-tests; enabled when the test passes) |
| `GET /mcp/servers/{server_id}/tools` | `mcp.read` | `200 [McpTool]` |
| `GET /mcp/servers/{server_id}/resources` | `mcp.read` | `200 [{ uri, name, title, description, mime_type }]` |
| `GET /mcp/servers/{server_id}/prompts` | `mcp.read` | `200 [{ name, title, description, arguments: [{ name, description, required }] }]` |
| `GET /mcp/tools` | `mcp.read` | `200 [McpTool]` — all tools in the workspace registry |
| `PATCH /mcp/tools/{tool_id}` | `mcp.manage` | body `{ enabled?, policy?, acknowledge_change? }` → `200 McpTool` |
| `POST /mcp/tools/{tool_id}/execute` | `mcp.execute` | body `{ arguments: {…} }` → `200 Execution` (finished) or `202 Execution` (`status=pending_approval`) |
| `GET /mcp/executions?server_id&tool_id&status&limit&cursor` | `mcp.read` | `200 Page<Execution>` |
| `GET /mcp/executions/{execution_id}` | `mcp.read` | `200 Execution` |
| `POST /mcp/executions/{execution_id}/approve` | `mcp.approve` | `200 Execution` (runs it now) |
| `POST /mcp/executions/{execution_id}/reject` | `mcp.approve` | `200 Execution` |

`TestResult`:
```json
{ "ok": true, "latency_ms": 182, "protocol_version": "2025-06-18",
  "server_info": { "name": "acme", "version": "1.2.0" }, "capabilities": { "tools": {} },
  "error": null }
```
`error` (when `ok=false`): `{ "code": "connection_failed | timeout | auth_failed | protocol_error | url_not_allowed", "message": "…" }`.

`DiscoveryResult`:
```json
{ "added": 3, "updated": 1, "removed": 0, "changed_requiring_review": 1,
  "rejected": [{ "name": "bad tool", "reason": "invalid tool name" }],
  "tools": [McpTool], "resources_count": 2, "prompts_count": 0 }
```
Tools whose definitions fail validation (bad name, non-object or invalid JSON Schema, oversized
schema/description) are listed in `rejected` and never registered. Discovery failures return
`409` with the gateway error code (`connection_failed`, `auth_failed`, `timeout`, `url_not_allowed`,
`protocol_error`).

### `McpTool`
```json
{
  "id": "…", "server_id": "…", "server_name": "Acme Tools",
  "name": "create_issue", "qualified_name": "acme_tools__create_issue",
  "title": "Create issue", "description": "…",
  "input_schema": { "type": "object", "properties": { … } }, "output_schema": null,
  "annotations": { "read_only_hint": false, "destructive_hint": true, "idempotent_hint": false, "open_world_hint": true },
  "enabled": false, "policy": "require_approval",
  "review_state": "new", "previous_definition": null,
  "is_available": true, "definition_hash": "sha256:…",
  "first_seen_at": "…", "last_seen_at": "…", "updated_at": "…"
}
```
* `policy`: `allow | require_approval | deny`. Default for newly discovered tools: `require_approval`, except tools annotated read-only, which default to `allow`. **Every** new tool starts `enabled=false`.
* `review_state`: `new` (never reviewed), `approved`, `changed` (the server changed the tool's definition; the tool is auto-disabled and needs `acknowledge_change: true` before it can be enabled again).
* `is_available=false`: the server no longer advertises the tool; execution is blocked.

### `Execution`
```json
{
  "id": "…", "server_id": "…", "server_name": "Acme Tools", "tool_id": "…",
  "tool_name": "create_issue", "qualified_name": "acme_tools__create_issue",
  "status": "succeeded", "source": "manual",
  "arguments": { "title": "Bug" },
  "result": { "is_error": false, "content": [{ "type": "text", "text": "…" }], "structured_content": null, "truncated": false },
  "error": null,
  "requested_by": { "id": "…", "full_name": "Ada" }, "approved_by": null,
  "duration_ms": 412, "created_at": "…", "started_at": "…", "finished_at": "…"
}
```
`status`: `pending_approval | running | succeeded | failed | rejected`. `source`: `manual | assistant | agent | workflow`.
Blocked requests are rejected **before** an execution is recorded: `409` with `tool_disabled, tool_denied,
tool_unavailable, tool_changed, server_disabled, circuit_open`; `422 invalid_arguments` (with `errors[].loc`
pointing into `arguments`); `429 rate_limited`; `402 plan_limit` (daily quota).
Failures *during* a recorded execution yield `status=failed` with `error.code` one of `timeout,
connection_failed, auth_failed, url_not_allowed, protocol_error, tool_error` (the tool returned
`isError`), `output_schema_violation` (structured output does not match the declared schema),
`concurrency_limited`, or `tool_changed` (definition changed between request and approval).
Tool output is untrusted: clients must render it as plain text / escaped JSON, never as HTML.
