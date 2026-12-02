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

## Phase 3 — Application integrations 🟡

Priority apps, in display order: GitHub, Gmail, LinkedIn, Google Calendar, Google Drive, Google
Sheets, Telegram. Each person connects *their own* accounts; connections are personal even in team
workspaces. Connector actions reuse the MCP tool registry, policy engine, approvals, quotas, rate
limits, execution log and audit trail.

| Area | Acceptance criteria | Status |
|---|---|---|
| Framework | Connector registry; OAuth 2.0 authorization code + PKCE (state, verifier, workspace and user bound in a signed HttpOnly cookie); per-app scopes; granted-scope check; encrypted tokens via SecretStore; refresh with margin and on 401; revocation on disconnect | ✅ `test_connections.py` (fake provider APIs that record every request) |
| Privacy | Only the owner runs a connection's actions, changes its policies, sees and confirms its executions; admins can remove others' connections (offboarding); leaving a workspace or deleting the account revokes and deletes the member's tokens | ✅ `test_connections_are_private_to_their_owner`, `test_member_cannot_remove_others_and_leaving_drops_their_apps` |
| Safety | Read-only actions run directly; actions that send, post or change data require the owner's confirmation by default; Gmail header-injection guard; plan limit on connected apps | ✅ |
| Connectors | GitHub (7 actions), Gmail (4), Google Calendar (4), Google Drive (3, read-only), Google Sheets (5), LinkedIn (profile + publish post), Telegram bot (4) | ✅ request/response contracts verified against fakes |
| Failure paths | Expired/revoked token → connection marked expired, reconnect reactivates it; provider 429 reported with retry-after; missing permissions reported; denied consent and forged state rejected | ✅ |
| UI | Applications page (priority apps first, connect via provider sign-in or bot token, per-action policies, run and confirm), dashboard banner and app widgets | ✅ `e2e/applications.spec.ts` |
| Live accounts | Connect/disconnect against real Google, GitHub and LinkedIn accounts | ⬜ needs the operator's OAuth client credentials (see ENVIRONMENT.md); Telegram works with any bot token |
| Not yet | Incremental background sync and provider webhooks (dashboard feeds); Outlook, Slack and the rest of the catalogue | ⬜ |

**External dependencies**: Google Cloud OAuth client (Gmail and Drive scopes are restricted: Google
verifies the app before public launch), GitHub OAuth App, LinkedIn developer app with "Sign In with
LinkedIn using OpenID Connect" and "Share on LinkedIn".

## Phase 4 — AI Command Center 🟡

A streaming assistant on any OpenAI-compatible model API (default: Google Gemini,
`gemini-3.5-flash-lite`, with configurable fallback models) and one platform key. The loop runs in
the OmniDesk API so every tool call goes through the backend's own policy engine. Conversations are
stored in a provider-neutral format; provider data that must be echoed back (Gemini thought
signatures on tool calls) is kept with each call.

| Area | Acceptance criteria | Status |
|---|---|---|
| Conversations | Personal (owner-only) multi-turn conversations; append-only history replayed unchanged (thinking blocks kept); title from first message; rename/delete | ✅ `test_assistant.py` |
| Streaming | Server-Sent Events (`text`, `tool_call`, `tool_result`, `approval_required`, `error`, `done`) through the Next.js proxy without buffering | ✅ (also verified end to end through the proxy with `scripts/fake_llm_server.py and live with Gemini`) |
| Tools | Offered tools = enabled MCP tools the person may execute + their *own* app-connection actions; deterministic order; names sanitised; tool results treated as untrusted | ✅ |
| Safety | Every call uses `request_execution` (policy, schema, quota, rate limit, audit, `source=assistant`); consequential calls pause the conversation until approved/rejected, then `continue` answers them; unknown tools / bad arguments answered with errors | ✅ |
| Limits | `ai_credits_monthly` per plan (one credit = one model request); provider errors, rate limits, refusals and "not configured" reported without breaking the conversation | ✅ |
| UI | Chat page with conversation list, Markdown answers, tool-call cards, approve/reject cards that auto-resume, tools popover, credit meter | ✅ `e2e/assistant.spec.ts` |
| Live model | Conversations and tool calls against the real Gemini API | ✅ verified manually with a Gemini key (chat + MCP tool call round trip); automated tests use an OpenAI-compatible fake served to the real `openai` SDK |
| Not yet | Bring-your-own key per workspace; per-message model choice; long-conversation summarisation; source citations | ⬜ |

## Phase 5 — Agents and workflow automation ✅

### AI Agents ✅

Saved, bounded assistants built on the Phase 4 loop. Tools are stored as portable keys
(`app:<connector>/<action>`, `mcp:<server_slug>/<tool>`) and matched at run time against the *runner's*
own tools, so a shared agent always acts through the runner's own accounts and permissions.

| Area | Acceptance criteria | Status |
|---|---|---|
| Definition | Name, description, instructions, tool keys, approval mode (`policy` / `always` / `read_only`), step limit 1–20, visibility (private / workspace) | ✅ `test_agents.py` |
| Scoping | Only the agent's tools are offered; read-only mode never offers write tools; "always" forces approval even for allowed tools; instructions wrapped as creator instructions under the platform rules | ✅ |
| Limits | Run stops at the agent's step limit (one step = one AI request = one plan credit) | ✅ |
| Sharing | Shared agents visible to the workspace, editable only by creator/owner/admin; runs personal; another member's run uses their own connection, never the creator's | ✅ |
| Runs | A run is an assistant conversation bound to the agent (`source: agent` executions, approvals, follow-ups); deleting the agent deletes its runs | ✅ |
| UI | Agents page with templates, editor (tool picker, approval modes, limits, sharing), run page with history | ✅ `e2e/agents.spec.ts`; verified live with Gemini |

### Workflow automation ✅

Visual automations that run in the background as their owner. Design and API: [WORKFLOWS.md](WORKFLOWS.md).

| Area | Acceptance criteria | Status |
|---|---|---|
| Editing | Graph of trigger + steps (action, AI, condition, filter, transform, HTTP, delay, approval, notify, output); validation with per-step issues; drafts can be invalid but can't be enabled or run | ✅ `test_workflows.py` |
| Versions | Every graph change is a new version; runs pin their version; restore; export/import (`omnidesk.workflow/v1`, secrets stripped); 5 templates | ✅ |
| Triggers | Manual (test runs, works while disabled), schedule (interval or daily/weekdays in a time zone), webhook (secret URL, rotation, `Idempotency-Key`) | ✅ |
| Exactly once | A duplicate trigger (webhook key, two schedulers racing on one slot) creates one run; an action's execution id is saved before it runs, so a crashed run resumes without repeating it | ✅ |
| Durability | Runs, delays, approvals and retry backoff live in PostgreSQL; runners claim with `SKIP LOCKED` + lease; an expired lease is picked up again | ✅ |
| Retries | Per-step attempts (1–5) with doubling backoff for temporary failures; write actions are never retried automatically; final failure surfaces the error on the run | ✅ |
| Approvals | Actions follow the tool policy (plus optional forced approval); approval steps; rejecting fails the run | ✅ |
| Cancellation | Stops before the next step; in-flight HTTP/AI calls and delays are interrupted; pending action approvals are withdrawn | ✅ |
| Safety | Runs as the owner under RLS; workflows private to their owner; HTTP steps use the SSRF-guarded egress policy; secret headers encrypted and never returned/exported; plan limits (`workflow_runs_monthly`, AI credits) | ✅ |
| UI | React Flow editor, run view with live progress | see `apps/web` |
| Not yet | App-event triggers (e.g. "new Gmail message"), loop steps | ⬜ planned |

## MCP Marketplace ✅

A catalogue of real public remote MCP servers, installable into a workspace in one click as an ordinary
Custom MCP Server. Design and API: [MARKETPLACE.md](MARKETPLACE.md).

| Area | Acceptance criteria | Status |
|---|---|---|
| Catalogue | 15 curated listings; each verified live through OmniDesk's own gateway on 2026-12-01: 9 verified with their real tool lists (DeepWiki, Context7, Microsoft Learn, AWS Knowledge, Cloudflare Docs, Hugging Face, GitMCP, Exa Search, Astro Docs), GitHub and Stripe live but needing a token, Linear/Notion/Sentry/Atlassian needing OAuth (listed, not installable) | ✅ `omnidesk.cli verify-marketplace` |
| Verification | Status per listing (`verified`, `auth_required`, `failed`, `unverified`) with time, protocol, server version and tool list; changing a listing's URL/auth resets it | ✅ `test_marketplace.py` |
| Install | Creates the server with the same validation, plan limit and encrypted credential handling as manual registration, then discovers tools (all disabled); duplicate install blocked; OAuth/failed listings refused | ✅ |
| Admin | Platform admins create, edit, publish/unpublish, delete and re-verify listings; everyone else gets 403 | ✅ |
| Not yet | MCP OAuth 2.1 (needed for Linear, Notion, Sentry, Atlassian); scheduled re-verification | ⬜ |

## Phase 6 — Knowledge and productivity ✅

### Knowledge Base & Universal Search ✅

Design and API: [KNOWLEDGE.md](KNOWLEDGE.md).

| Area | Acceptance criteria | Status |
|---|---|---|
| Intake | PDF, Word, Excel, CSV, Markdown, text, web pages (SSRF-guarded) and pasted text; type checked by content; size and zip-bomb limits; durable background processing (lease + retry) | ✅ `test_knowledge.py` |
| Extraction | Passages keep their location (page, sheet + rows, section, table); scripts/macros never executed; scanned PDFs without text fail clearly | ✅ |
| Search | Hybrid: PostgreSQL full-text (all words, then any word) + pgvector meaning search (Gemini `gemini-embedding-001`, 768 dims; relevance cutoff 0.6 calibrated on real embeddings), merged with Reciprocal Rank Fusion | ✅ |
| Ask | Answers only from passages the caller may see, with `[n]` citations; honest "not found" without an AI call; counts one AI credit | ✅ |
| Privacy | Private/workspace visibility enforced in every query; per-document AI switch (no embeddings, never sent to AI); delete removes file, text and vectors; plan limits | ✅ |
| Universal search | Documents, conversations, agents, workflows, tools, plus live Gmail/Drive search through read-only actions (logged as `source: search`); search history | ✅ |
| Not yet | Malware scanning (ClamAV), OCR for scanned PDFs, S3 storage backend, Google Drive as a synced source, assistant tool for knowledge search | ⬜ |

### AI memory, tasks, calendar & notifications ✅

Design and API: [PRODUCTIVITY.md](PRODUCTIVITY.md).

| Area | Acceptance criteria | Status |
|---|---|---|
| AI memory | Per-person memories added to assistant/agent instructions (bounded); secrets refused (passwords, keys, tokens, card numbers with Luhn check); global switch, export, delete all; AI suggestions from a conversation (1 credit) | ✅ `test_productivity.py`, real Gemini |
| Tasks | Board + list, private/workspace visibility, assignees (notified), priorities, due dates with overdue, reminders by in-app + email from the background runner (once per reminder), AI task extraction from text | ✅ |
| Calendar | OmniDesk events + Google Calendar (through the connected app's read action), conflicts, free-slot finder in the person's time zone, creating Google events through the approval policy | ✅ |
| Notifications | Inbox with unread count, per-type in-app/email preferences, emails sent in the background; approval requests, workflow failures, task reminders/assignments, integration alerts (deduplicated daily), knowledge failures, billing, support access | ✅ |

## Phase 7 — Commercial SaaS ✅

Design and API: [BILLING.md](BILLING.md), [ADMIN.md](ADMIN.md).

| Area | Acceptance criteria | Status |
|---|---|---|
| Billing | Stripe Checkout + Customer Portal, plan switch with proration, cancel at period end / resume, invoices; HMAC-verified idempotent webhooks; `incomplete` never grants a plan, `past_due` keeps access, ended → Free; usage metering for every plan limit; `stripe-sync` creates prices | ✅ `test_billing.py` (Stripe API simulated in tests; needs your Stripe test keys for a live run) |
| Super Admin | Aggregate platform metrics (users, workspaces, plans, MRR, usage, 24 h health, system config), workspace and user directories (metadata only), audited plan assignment, suspension that signs people out everywhere, admin audit trail | ✅ `test_admin.py`, real stack |
| Support access | Admin requests with reason and duration → owner approves/denies/revokes → time-limited read-only diagnostics (errors and health only, no content); every step audited and visible to the owner | ✅ |
| Analytics | Per-workspace daily series in the viewer's time zone, top tools/workflows, sources, members | ✅ |
| Enterprise SSO | OIDC with PKCE + ID-token validation (JWKS, issuer, audience, nonce), DNS TXT domain verification (one workspace per domain), just-in-time accounts and membership, optional enforcement with owner break-glass | ✅ `test_sso.py` (identity provider simulated in tests) |
| Not yet | SAML, SCIM provisioning, metered (usage-based) Stripe prices, tax/VAT settings | ⬜ |

## Phase 8 — Production readiness ✅

Details: [OPERATIONS.md](OPERATIONS.md), [SECURITY.md](SECURITY.md).

| Area | Acceptance criteria | Status |
|---|---|---|
| Metrics | Prometheus `/metrics` (route-template labels, background jobs, queues, MCP health), token-protected in production; alert rules | ✅ `test_observability.py`, live Prometheus scrape |
| Tracing | OpenTelemetry (FastAPI, SQL, httpx) over OTLP, trace ids in logs | ✅ verified in Jaeger with SQL child spans |
| Dashboards | Grafana provisioned with data sources and the OmniDesk API dashboard (`--profile observability`) | ✅ |
| Load test | k6 scenario for authenticated reads + task writes with thresholds | ✅ 9,525 requests, 0 errors, p95 481 ms on a laptop dev server |
| E2E in CI | Playwright (mocked API) and a real-stack job (API + PostgreSQL + Redis + Mailpit + MCP server) | ✅ workflow linted with actionlint; real-stack spec passes locally |
| Backup / restore | `backup.py` + `restore_drill.py` (checksums, row counts, RLS coverage, files) | ✅ drill passed |
| Retention | Scheduled purge of operational data with configurable periods | ✅ `test_retention.py` |
| Hardening | Security headers, request-id sanitising, dependency audits clean, migration round trip in CI | ✅ |
| Not yet | Third-party penetration test, ClamAV malware scanning, multi-region / HA database, SLOs with error budgets | ⬜ |
