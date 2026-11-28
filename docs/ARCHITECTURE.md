# OmniDesk AI — Architecture

> Status: Phase 1 (Foundation) and Phase 2 (MCP Gateway) are implemented and tested. Later phases
> are designed here and tracked in [ROADMAP.md](ROADMAP.md).

## 1. Shape of the system

OmniDesk is a **modular monolith**: one Python codebase (`apps/api`) with hard internal module
boundaries, deployed as two process types (API and worker), plus a Next.js web app. Each module can
be extracted into a service later because modules talk through service interfaces, not shared
globals. Until then, a monolith avoids distributed-system costs (network hops, partial failure,
duplicated auth) that an MVP doesn't need.

```mermaid
flowchart LR
  Browser -->|HTTPS| Nginx
  Nginx -->|/| Web[Next.js web app]
  Nginx -->|/api| API[FastAPI API]
  Web -->|server-side fetch /api| API
  API --> PG[(PostgreSQL 17 + pgvector<br/>RLS enforced)]
  API --> Redis[(Redis<br/>rate limits, queues)]
  Worker[Celery worker + beat] --> PG
  Worker --> Redis
  API -->|SSRF-guarded HTTPS| MCP[(Remote MCP servers)]
  Worker -->|SSRF-guarded HTTPS| MCP
  API -->|SMTP| Mail[Mail server]
```

| Process | Responsibility | Scaling |
|---|---|---|
| `web` (Next.js) | Landing page, authenticated app UI, proxies `/api/*` so cookies stay first-party | Stateless; scale horizontally |
| `api` (FastAPI/uvicorn) | REST API, auth, tenancy, MCP Gateway (interactive calls) | Stateless; scale horizontally |
| `worker` (Celery) | Scheduled and long-running jobs (MCP health sweeps now; agents and workflows later) | Scale by queue depth |
| PostgreSQL | System of record, RLS tenant isolation, pgvector (Phase 6) | Vertical first, then read replicas |
| Redis | Rate limiting, concurrency counters, Celery broker | Single node, then managed or HA |

## 2. Backend module map (`apps/api/src/omnidesk`)

| Module | Contents |
|---|---|
| `core/` | config, DB engines and RLS context, crypto (envelope encryption), egress policy (SSRF), security (passwords, JWT), rate limiting, email, logging, errors |
| `models/` | SQLAlchemy models, one file per domain |
| `tenancy.py` | Deterministic role-to-permission map (the authorization source of truth) |
| `services/` | auth, workspaces, audit, secrets (`SecretStore`), entitlements (plan limits), oauth providers |
| `mcp/` | `client` (official SDK, guarded transport), `registry` (tool sync, hashing, namespacing), `policy` (deterministic execution decisions), `results` (untrusted-output normalisation), `service` (orchestration) |
| `integrations/` | Connector adapter interface + registry, marketplace catalogue |
| `api/` | dependencies (auth, CSRF, tenant context, permissions), schemas (wire contract), serializers, routes |
| `workers/` | Celery app and task implementations |
| `cli.py` | Operator commands (`check-config`, `rotate-secrets`) |

Rules that keep boundaries clean:
* Routes do HTTP concerns only (parsing, status codes). Business rules live in `services/` and `mcp/`.
* Nothing outside `core/db.py` sets the RLS context directly; routes call `set_rls_context`.
* Remote I/O never happens inside an open DB transaction (see §5).

## 3. Request lifecycle and trust boundaries

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant DB as PostgreSQL (RLS)
  B->>A: PATCH /api/v1/workspaces/{ws}/mcp/tools/{id} (cookie + X-CSRF-Token)
  A->>A: verify JWT signature/exp, CSRF double-submit
  A->>DB: load user + live session row (revocation check)
  A->>DB: SELECT membership WHERE workspace=ws AND user=me
  alt not a member
    A-->>B: 404 workspace_not_found (existence not leaked)
  end
  A->>DB: set_config(app.user_id, app.workspace_id) for this transaction
  A->>A: require("mcp.manage") from role→permission map
  A->>DB: UPDATE mcp_tools ... (RLS: workspace_id must match context)
  A->>DB: INSERT audit_logs
  A-->>B: 200
```

* **The workspace id in the URL is never trusted.** Membership is resolved server-side, and RLS
  independently guarantees that a missing `WHERE` clause cannot leak data.
* **The language model is never a security boundary** (Phase 4+). Every tool call, whatever its
  source (`manual | assistant | agent | workflow`), goes through the same deterministic policy
  engine (`mcp/policy.py`), permission checks and approval flow.

## 4. Multi-tenancy

* **Tenant = workspace.** Users own a personal workspace (created at sign-up) and can create or join
  team workspaces. Membership roles: `owner | admin | member | viewer`
  (see [API.md](API.md#roles--permissions-deterministic-enforced-in-the-backend)).
* **Database enforcement**: tenant tables have `ENABLE ROW LEVEL SECURITY` with policies on
  `app_current_workspace()`. The runtime DB role (`omnidesk_app`) neither owns the tables nor has
  `BYPASSRLS`. A separate owner connection (the "system session") is used only for a few audited
  cross-tenant operations: invitation lookup by token, account deletion, and selecting which servers
  are due for health checks (ids only).
* **Context propagation**: `TenantSession` re-applies `set_config(..., is_local => true)` at the
  start of every transaction, so the context survives intermediate commits and cannot leak across
  pooled connections.
* **Organizations**: in this phase a team workspace is the organizational unit and the billing
  unit. An `organizations` layer that groups several workspaces under one enterprise identity is
  planned with enterprise SSO (Phase 7).

## 5. MCP Gateway (Phase 2)

```mermaid
flowchart TB
  subgraph Gateway
    Reg[Server registry<br/>URL policy · encrypted creds] --> Disc[Discovery<br/>tools/resources/prompts]
    Disc --> TR[Tool registry<br/>namespacing · definition hash]
    TR --> Pol[Policy engine<br/>enabled · review_state · allow/approve/deny]
    Pol -->|allow| Run[Executor<br/>timeouts · retries · concurrency · circuit breaker]
    Pol -->|require_approval| Appr[Approval queue<br/>row-locked, idempotent]
    Appr --> Run
    Run --> Norm[Result normaliser<br/>size caps · binary stripped · schema check]
    Norm --> Log[Execution log + audit]
  end
  Run -->|GuardedTransport| Remote[(Remote MCP server)]
```

* **Official SDK** (`mcp` 2.x): `Client` with Streamable HTTP (`mode="auto"`, which negotiates the
  `2026-07-28` discovery-based protocol and falls back to the initialize handshake) or legacy SSE.
* **Stateless sessions**: each operation opens a short-lived session (connect → negotiate → operate →
  close). Any replica can serve any request, and sessions are never shared between tenants. Pooling
  sessions per (workspace, server) is a possible later optimisation, and the interface allows it.
* **No DB transaction is held during remote I/O**: execution state moves `pending_approval → running
  → succeeded/failed`, and each transition is committed separately.
* **Safety defaults**: newly discovered tools are disabled. Read-only tools default to policy
  `allow`, and all others to `require_approval`. A changed definition (detected by SHA-256 over the
  canonical definition) disables the tool and flags it `changed` until an admin reviews the diff. A
  vanished tool becomes `is_available=false`.
* **Retries only when safe**: probes and discovery retry transient failures with exponential
  backoff and full jitter. Tool calls retry only when the tool declares `readOnlyHint` or
  `idempotentHint`, which prevents duplicate side effects.
* **Circuit breaker**: after N consecutive connection failures the server becomes `unhealthy` and
  calls are refused for a cool-down window.
* **Limits**: per-workspace rate limit (Redis), per-workspace concurrency cap, daily quota from the
  plan, per-server timeout, result size cap.
* **stdio servers** are deliberately not supported server-side: the platform never executes
  user-supplied commands. A local desktop bridge is a planned future module.

## 6. Frontend (`apps/web`)

Next.js App Router with TypeScript, Tailwind CSS v4 and shadcn/ui-style components. TanStack Query
holds all server state; Zustand holds UI state only (sidebar, last workspace, widget prefs). The
web server proxies `/api/*` to the API, so the browser stays same-origin: cookies are first-party
and `SameSite=Lax` and no CORS is needed. Navigation is generated from `GET /api/v1/meta`
(module availability) and the caller's workspace permissions.

## 7. Key decisions

| Decision | Choice | Why |
|---|---|---|
| Identity provider | First-party auth (argon2id, rotating refresh tokens) + Google/GitHub OAuth | Keeps the dev stack small; Keycloak/enterprise OIDC is added behind the same session model for Enterprise SSO (Phase 7) |
| Tenant isolation | App-level checks **and** PostgreSQL RLS | Defence in depth: a missed filter is a bug, not a breach |
| Secrets | Envelope encryption (AES-256-GCM, per-secret DEK, key ring with rotation) behind a `SecretStore` interface | Works anywhere; a Vault/KMS backend plugs in behind the same interface |
| Sessions | HttpOnly cookies + CSRF double-submit; Bearer tokens for API clients | Tokens are never readable by JS; XSS cannot exfiltrate sessions |
| IDs | UUIDv7 | Unguessable and index-friendly (time-ordered) |
| MCP sessions | Per-operation, stateless | Horizontal scaling, tenant isolation, simple failure model |
| Background jobs | Celery + Redis | Mature, supports beat scheduling, acks-late redelivery |
| Pricing/limits | Rows in `plans` | Configurable without deploys; Stripe IDs attach in Phase 7 |

## 8. Observability

Logs are structured JSON (structlog) with a request id on every line. Secret-bearing keys are
redacted. `/healthz` gives liveness and `/readyz` checks DB and Redis. OpenTelemetry traces and
Prometheus metrics are part of Phase 8; the request-id plumbing is already in place.
