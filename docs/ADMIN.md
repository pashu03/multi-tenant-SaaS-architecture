# Super Admin, support access, analytics & enterprise SSO — design and API contract

## Super Admin panel

For platform administrators (`users.is_platform_admin`; grant with
`uv run python -m omnidesk.cli make-admin you@example.com`, or list emails in `PLATFORM_ADMIN_EMAILS`).
All routes: `/api/v1/admin/*`, `403 forbidden` for everyone else.

**Principle: aggregate metrics and metadata only.** Administrators never see conversations, documents,
tool arguments/results, credentials or other workspace content. Looking at a workspace's diagnostics needs
an owner-approved, time-limited support grant (below).

| Method & path | Result |
|---|---|
| `GET /overview` | `{ users: {total, active_30d, new_7d, admins, suspended, unverified}, workspaces: {total, personal, team}, plans: [{key, name, workspaces, paying}], mrr_cents, signups_30d: [{date, count}], usage_month: {ai_requests, tool_executions, workflow_runs, knowledge_documents, knowledge_storage_mb}, health_24h: {tool_executions, tool_failures, tool_p95_ms, workflow_runs, workflow_failures, workflow_active, workflow_backlog, mcp_servers, mcp_servers_unhealthy, knowledge_failed, knowledge_processing}, system: {environment, email_mode, stripe_enabled, ai_enabled, ai_model, background_runner, rate_limiter} }` |
| `GET /workspaces?q=&plan=&cursor=&limit=` | `Page<{ id, name, type, plan_key, subscription_status, managed_by, members, owner: {id,email,full_name}, created_at }>` — `q` matches name, slug or owner email |
| `GET /workspaces/{id}` | the above + `counts: {mcp_servers, connected_apps, workflows, knowledge_documents, tool_executions_30d, workflow_runs_30d}` + `support_grants: [SupportGrant]` |
| `POST /workspaces/{id}/plan` | `{ plan_key, reason }` → assign a plan (Enterprise contracts, comps). `409 stripe_managed` if the workspace pays through Stripe. Audited in the workspace; owners notified |
| `GET /users?q=&status=active\|suspended\|admin\|unverified` | `Page<{ id, email, full_name, is_active, is_platform_admin, email_verified, workspaces, last_login_at, created_at }>` |
| `POST /users/{id}/suspend` / `/reactivate` | `{ reason }` → suspension signs the person out everywhere and blocks sign-in. `409 self_action`, `409 target_is_admin` |
| `GET /audit?cursor=` | `Page<AuditLog>` of administrator actions (`admin.*`, `support.*`, `billing.plan_assigned`) |
| `GET /support-access` | the administrator's own grants (with `workspace_name`) |
| `POST /workspaces/{id}/support-access` | `{ reason (10–500), hours (1–72, default 4) }` → `201 SupportGrant` (`requested`); owners get a `support_access` notification + email. `409 grant_exists` |
| `GET /workspaces/{id}/diagnostics` | needs an active grant, else `403 support_access_required`. Returns `{ expires_at, mcp_servers: [{name, status, enabled, transport, last_checked_at, last_error, consecutive_failures}], failed_executions: [{created_at, server, tool, source, error_code, error_message, duration_ms}], failed_workflow_runs: [{created_at, workflow, trigger, error_code, error_node_id, error_message}], failed_documents: [{updated_at, source_type, mime_type, error}], integrations: [{connector, status, last_error, last_used_at}] }` (last 7 days; no arguments, results, content or account names). Every view is audited as `support.viewed` |

## Support access (workspace side)

`SupportGrant`: `{ id, workspace_id, workspace_name?, admin: UserRef|null, reason, hours, status:
"requested|approved|denied|revoked|expired", requested_at, decided_by: UserRef|null, decided_at,
expires_at, active }`

Base `/api/v1/workspaces/{workspace_id}/support-access`, permission `workspace.update` to view; decisions
are **owner only** (`403 owner_only`).

| Method & path | Result |
|---|---|
| `GET ""` | `[SupportGrant]` newest first |
| `POST /{grant_id}/approve` | starts the clock (`expires_at = now + hours`); `409 already_decided` |
| `POST /{grant_id}/deny` | `409 already_decided` |
| `POST /{grant_id}/revoke` | ends active access immediately; `409 not_active` |

## Workspace analytics

`GET /api/v1/workspaces/{workspace_id}/analytics?days=7|30|90` (permission `audit.read`: owners, admins;
`422 invalid_range`). Days are bucketed in the viewer's time zone.

```json
{ "days": 30, "timezone": "Asia/Kolkata",
  "totals": { "ai_requests": 0, "tool_executions": 0, "tool_failures": 0, "workflow_runs": 0, "workflow_failures": 0, "searches": 0, "tasks_completed": 0 },
  "daily": [{ "date": "2026-11-02", "ai_requests": 0, "tool_executions": 0, "tool_failures": 0, "workflow_runs": 0, "workflow_failures": 0, "searches": 0 }],
  "top_tools": [{ "server": "GitHub", "tool": "search_issues", "executions": 12, "failures": 1, "avg_duration_ms": 840 }],
  "executions_by_source": { "manual": 3, "assistant": 9, "workflow": 4 },
  "top_workflows": [{ "id": "…", "name": "Daily digest", "runs": 30, "failures": 2, "avg_duration_seconds": 4.2 }],
  "members": [{ "user_id": "…", "name": "Ada", "ai_requests": 40, "tool_executions": 12 }] }
```

## Enterprise single sign-on (OIDC)

Requires a **team** workspace on a plan with the `sso` feature (Enterprise). Works with any OpenID
Connect provider (Okta, Microsoft Entra ID, Google Workspace, Auth0, Keycloak, …). SAML is not supported
yet.

Setup (owner):
1. **Verify a domain** — add `acme.com`, create the DNS TXT record `_omnidesk-challenge.acme.com` with
   the shown value, press Verify. A verified domain belongs to one workspace only.
2. **Create an app in the identity provider** — type "web", redirect URI = `callback_url` shown in
   settings (`{API_BASE_URL}/api/v1/auth/sso/callback`), scopes `openid email profile`.
3. **Connect** — issuer URL, client ID, client secret. OmniDesk reads the provider's discovery document
   (checked against the egress policy) and stores the secret encrypted.
4. Optional **Enforce SSO** — people with that email domain must use SSO; password and Google/GitHub
   sign-in are refused (`403 sso_required`). Workspace owners are exempt (break-glass).

Sign-in: the login page asks for the work email → `POST /api/v1/auth/sso/start { email, redirect_to? }`
→ `200 { url }` (and a short-lived state cookie) → browser goes to the provider → provider redirects to
`/api/v1/auth/sso/callback` → session cookies, redirect to `/w/{workspace_id}` (or `redirect_to`). New
people are created (email already verified) and join the workspace with the default role; on errors the
browser lands on `/login?error=<code>` (`sso_denied`, `oauth_state_invalid`, `invalid_token`,
`sso_domain_mismatch`, `sso_subject_mismatch`, `seat_limit`, `account_disabled`,
`token_exchange_failed`, `provider_unreachable`, `sso_not_configured`). `404 sso_not_configured` from
`/start` when the domain has no SSO.

ID tokens are validated: signature via the provider's JWKS, issuer, audience = client ID, expiry, nonce;
PKCE (S256) is used; the asserted email must be in one of the workspace's verified domains.

Base `/api/v1/workspaces/{workspace_id}/sso` — view: `workspace.update`; changes: owner only.

| Method & path | Body | Result |
|---|---|---|
| `GET ""` | – | `{ available, unavailable_reason, callback_url, domains: [Domain], connection: { issuer, client_id, has_client_secret, default_role, enabled, enforce, last_login_at, last_error, updated_at } \| null }` |
| `POST /domains` | `{ domain }` | `201 Domain { id, domain, verified, verified_at, last_checked_at, txt_name, txt_value }`; `402 plan_feature`, `409 domain_exists`, `422 invalid_domain` |
| `POST /domains/{id}/verify` | – | `200 Domain`; `422 domain_not_verified`, `409 domain_claimed` |
| `DELETE /domains/{id}` | – | `204` |
| `PUT ""` | `{ issuer, client_id, client_secret?, default_role: member\|viewer, enabled, enforce }` | `200 SsoSettings`; `422 client_secret_required / issuer_mismatch / discovery_incomplete / url_not_allowed / provider_unreachable / enforce_needs_domain` |
| `DELETE ""` | – | `204` |

Audit actions: `sso.domain_added`, `sso.domain_verified`, `sso.domain_removed`, `sso.configured`,
`sso.removed`, `sso.login`, `member.joined_via_sso`.
