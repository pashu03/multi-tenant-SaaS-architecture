# Roadmap and acceptance criteria

Status legend: ✅ done and verified by automated tests · 🟡 partially done · ⬜ not started.
A phase is complete only when every acceptance criterion is verified.

## Phase 1 — Foundation ✅

| Area | Acceptance criteria | Status |
|---|---|---|
| Project | Monorepo, Docker Compose (Postgres+pgvector, Redis, Mailpit, API, worker, web, Nginx), `.env.example`, secret generator, CI | ✅ |
| Database | Alembic migrations; RLS on every tenant table; least-privilege runtime role; append-only audit log | ✅ `test_tenant_isolation.py` |
| Auth | Register → verify email → login; refresh rotation with reuse detection; logout; forgot/reset password revokes sessions; change password; session list/revoke; CSRF; Bearer for API clients; rate limits | ✅ `test_auth.py` |
| Social login | Google (OIDC) and GitHub with state + PKCE + nonce; verified-email-only linking; open-redirect protection | 🟡 callback logic verified with a fake provider (`test_oauth.py`); a live exchange needs real client credentials |
| Workspaces | Personal workspace at sign-up; team workspaces; switch; rename/slug; delete with confirmation; plan limits | ✅ `test_workspaces.py` |
| Team & RBAC | Invitations (email-bound, single-use, expiring); owner/admin/member/viewer; owner protections; leave | ✅ |
| Account | Data export (no credentials); account deletion with ownership-transfer guard | ✅ |
| UI | Design system, landing page, auth pages, app shell (sidebar, command palette, workspace switcher, themes), dashboard, settings | see `apps/web` |

## Phase 2 — MCP Gateway ✅

| Area | Acceptance criteria | Status |
|---|---|---|
| Registration | Name/URL/transport/auth (none, bearer, API key)/custom headers/timeout/capabilities; SSRF-validated URL; reserved headers rejected; encrypted credentials, never returned | ✅ |
| Connectivity | Streamable HTTP and SSE via the official SDK; protocol negotiation; server info and capabilities stored | ✅ (Streamable HTTP and legacy SSE both tested end to end against SDK servers) |
| Discovery | Tools (paginated), resources, prompts; schema validation; namespaced `slug__tool` | ✅ |
| Registry safety | New tools disabled; read-only → allow, others → approval; definition-hash change detection disables the tool until acknowledged; removed tools marked unavailable | ✅ |
| Execution | Input-schema validation; policy engine; approval flow (row-locked, idempotent, re-evaluated at run time); timeouts; safe retries; output normalisation and output-schema check; execution log + audit | ✅ |
| Resilience | Health status, consecutive failures, circuit breaker, periodic health sweep (Celery beat) | ✅ `test_workers.py` |
| Limits | Per-workspace rate limit and concurrency; daily plan quota; plan limit on server count | ✅ |
| SSRF | Private/loopback/link-local/metadata blocked; DNS answers validated; connection pinned (rebinding-safe); enforced at registration and at connect time | ✅ `test_security_units.py`, `test_gateway_blocks_ssrf_at_connect_time` |
| Not yet | MCP OAuth 2.1 (protected-resource metadata, dynamic client registration, token refresh); progress notifications and cancellation in the UI; per-tool role overrides | ⬜ → Phase 2b |

## Phase 3 — Application integrations ⬜

Generic OAuth connection framework (per-provider scopes, encrypted refresh tokens, revocation,
incremental sync cursors, provider webhooks). Native connectors: Gmail, Google Calendar, GitHub.
LinkedIn is limited to "Share on LinkedIn", because LinkedIn's public API doesn't allow reading
feeds or connections. Connector tools flow through the same policy and approval engine as MCP tools.

*Acceptance*: connect/disconnect with real accounts. Token refresh and revocation are verified.
Sync is incremental. Expired-token and provider rate-limit paths are tested with recorded fixtures.

**External dependencies**: Google Cloud OAuth client (Gmail scopes are restricted and need app
verification for production), GitHub OAuth app, LinkedIn developer app.

## Phase 4 — AI Command Center ⬜

Provider abstraction (OpenAI, Anthropic, Gemini, Ollama, OpenAI-compatible endpoints), BYO keys
stored through `SecretStore`, capability detection (tool calling, streaming, context window),
LangGraph planner/executor, streaming over SSE, conversation history, attachments, approvals for
consequential tool calls, token and cost metering, tool-description injection screening, and
context budgeting (only relevant tools and memories are sent).

*Acceptance*: a multi-step task across two servers completes with an approval checkpoint.
Prompt-injection fixtures in tool output cannot trigger unapproved actions. Per-user limits are
enforced. Agentic mode is disabled for models without reliable tool calling.

## Phase 5 — Agents and workflow automation ⬜

Agent builder (instructions, model, tools, knowledge, memory, permissions, limits, schedule).
React Flow editor. Durable executions with idempotency keys and bounded retries. Versioning,
import/export, templates, real-time progress.

*Acceptance*: a duplicate trigger produces exactly one side effect. A failed step retries with
backoff and then surfaces an error. Cancellation stops in-flight runs.

## Phase 6 — Knowledge and productivity ⬜

Document ingestion (PDF, DOCX, CSV/XLSX, Markdown) with malware scanning. Chunking and pgvector
embeddings. RAG with source attribution under document-level permissions. Memory management
(view, edit, export, delete). Tasks, calendar views, notification centre.

## Phase 7 — Commercial SaaS ⬜

Stripe Checkout and customer portal, verified webhooks, usage metering, upgrades/downgrades.
Organizations and enterprise SSO (OIDC/SAML via Keycloak or similar). Super Admin panel
(aggregate metrics only, audited support access). Analytics.

## Phase 8 — Production readiness ⬜

OpenTelemetry tracing, Prometheus metrics and Grafana dashboards, load tests, Playwright E2E in
CI, backup/restore drills, retention purge jobs, penetration test.
