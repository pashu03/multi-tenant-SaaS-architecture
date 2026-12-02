# OmniDesk AI

**Connect Anything. Control Everything. One Intelligent Workspace.**

OmniDesk AI is a multi-tenant SaaS platform where individuals and teams connect their own
applications, APIs and MCP servers, then work with them from one secure, AI-powered workspace.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 — Foundation | Auth (email + Google/GitHub), workspaces, RBAC, invitations, audit log, data export/deletion, RLS tenant isolation, design system, landing page, app shell, dashboard, settings | ✅ Implemented and tested |
| 2 — MCP Gateway | Custom MCP servers (Streamable HTTP/SSE), discovery, tool registry with change detection, per-tool policies, human approvals, execution logs, health monitoring, SSRF protection | ✅ Implemented and tested (MCP OAuth still to do) |
| 3 — App connections | GitHub, Gmail, LinkedIn, Google Calendar, Google Drive, Google Sheets, Telegram: personal OAuth/token connections, encrypted tokens with refresh and revocation, actions through the same policy/approval engine | ✅ Implemented and tested against provider fakes; live use needs your OAuth credentials ([docs/ENVIRONMENT.md](docs/ENVIRONMENT.md)) |
| 4 — AI Assistant | Streaming assistant on any OpenAI-compatible model (default Google Gemini) that uses your connected apps and MCP tools through the same policy/approval engine, with plan credits | ✅ Implemented and tested; set `AI_API_KEY` (free Gemini key) to use it |
| 5 — AI Agents | Saved agents with instructions, chosen tools, approval modes, step limits and workspace sharing; each runner uses their own accounts | ✅ Implemented and tested (verified live with Gemini) |
| 5 — Workflows & Marketplace | Visual workflow editor with a durable engine (schedules, webhooks, approvals, retries); MCP Marketplace of live-verified public servers | ✅ Implemented and tested ([docs/WORKFLOWS.md](docs/WORKFLOWS.md), [docs/MARKETPLACE.md](docs/MARKETPLACE.md)) |
| 6 — Knowledge & productivity | Knowledge base with hybrid search and cited answers, universal search, AI memory, tasks, calendar (incl. Google), notification centre | ✅ Implemented and tested (verified live with Gemini) ([docs/KNOWLEDGE.md](docs/KNOWLEDGE.md), [docs/PRODUCTIVITY.md](docs/PRODUCTIVITY.md)) |
| 7 — Commercial SaaS | Stripe billing and usage metering, Super Admin panel, owner-approved support access, analytics, enterprise OIDC SSO with verified domains | ✅ Implemented and tested; live payments need your Stripe keys ([docs/BILLING.md](docs/BILLING.md), [docs/ADMIN.md](docs/ADMIN.md)) |
| 8 — Production readiness | Prometheus metrics + alerts, OpenTelemetry tracing, Grafana dashboard, k6 load test, backup/restore drill, retention purge, E2E in CI, hardening | ✅ Implemented and verified ([docs/OPERATIONS.md](docs/OPERATIONS.md)); a third-party pentest is still to do |

Everything shown in the product reflects real data. Modules that aren't built yet are labelled
"planned" in the navigation and the integration catalogue. Nothing is faked.

## Quick start (Docker + local dev)

**One command** (after the first-time setup below): from the repository root run

```bash
npm run dev        # starts Docker if needed, Postgres/Redis/Mailpit, migrations, API :8000 and web :3000
npm run dev:down   # stops the database containers (Ctrl+C already stops the API and web app)
```

First-time setup: `python scripts/generate_secrets.py`, then `cd apps/api && uv sync`. The web
dependencies are installed automatically on the first `npm run dev`.

Manual steps, if you prefer separate terminals:

Prerequisites: Docker, Python 3.12+ with [uv](https://docs.astral.sh/uv/), Node.js 24.

```bash
python scripts/generate_secrets.py            # writes .env with fresh random secrets
docker compose up -d postgres redis mailpit   # Postgres 17 + pgvector, Redis, Mailpit

cd apps/api
uv sync
uv run alembic upgrade head                   # tables, RLS policies, plans
uv run uvicorn --factory omnidesk.main:app_factory --reload --port 8000

# new terminal
cd apps/web
npm install
npm run dev                                   # http://localhost:3000
```

* Verification and invitation emails land in **Mailpit**: <http://localhost:8025>
* API docs (OpenAPI): <http://localhost:8000/api/docs>
* Try the gateway without external accounts. Run the demo MCP server
  (`uv run python scripts/demo_mcp_server.py`), start the API with `MCP_ALLOW_HTTP=true
  MCP_ALLOW_PRIVATE_NETWORKS=true`, then add `http://127.0.0.1:8765/mcp` under
  **Custom MCP Servers**.
* If port 5432 is reserved on your machine, set `POSTGRES_PORT=55432` and update the two
  `DATABASE_*` URLs in `.env`.

Full stack in containers: `docker compose --profile app --profile proxy up -d --build`
(Nginx on port 80). See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for HTTPS, backups and the
production checklist.

## Repository layout

```text
apps/
  api/            FastAPI modular monolith: identity, tenancy, MCP Gateway, workers (Python 3.13, uv)
    src/omnidesk/ core/ models/ services/ mcp/ integrations/ api/ workers/
    migrations/   Alembic (0001 schema, 0002 RLS + grants + plan seed)
    tests/        pytest suite against real Postgres + real MCP servers
    scripts/      demo MCP server (development only)
  web/            Next.js App Router, TypeScript, Tailwind v4, shadcn/ui, TanStack Query, Zustand
infrastructure/   postgres init (least-privilege role), nginx
docs/             architecture, API contract, database/ER, security, roadmap, deployment, env
scripts/          generate_secrets.py
.github/          CI: lint, tests, build, dependency audit, secret scan
```

The spec suggested a separate `services/` tree. It's collapsed into modules inside `apps/api`
to avoid premature microservices: `omnidesk.mcp` is the MCP gateway and `omnidesk.workers` the
background workers. Each module has a clean interface and can be extracted later.

## Testing

```bash
cd apps/api && uv run pytest            # 91 tests; uses the <POSTGRES_DB>_test database
cd apps/web && npm run lint && npx tsc --noEmit && npm run build
cd apps/web && PLAYWRIGHT_CHANNEL=chrome npx playwright test   # UI smoke/flow tests
```

The backend suite connects as the least-privilege runtime role, so RLS policies are exercised on
every test. It covers:

- auth flows, including refresh-token reuse, CSRF and password reset
- RBAC and invitations
- cross-tenant access at the API level and directly in SQL
- SSRF and DNS-rebinding defences
- envelope encryption and key rotation
- MCP gateway end to end against real SDK servers: discovery, approvals, tool change detection,
  untrusted and oversized output, timeouts, circuit breaker, bearer and custom-header auth
- background health checks

## Documentation

* [Architecture](docs/ARCHITECTURE.md): system shape, module boundaries, MCP gateway design, key decisions
* [API contract](docs/API.md): every endpoint, payload and error code (live OpenAPI at `/api/docs`)
* [Database](docs/DATABASE.md): ER diagram, RLS policies, retention, planned entities
* [Security](docs/SECURITY.md): threat model, MCP-specific controls, known gaps
* [Roadmap](docs/ROADMAP.md): phases with acceptance criteria and verified status
* [Deployment](docs/DEPLOYMENT.md): local, VPS, HTTPS, backups/restore, migration path
* [Environment](docs/ENVIRONMENT.md): every configuration variable
* [Operations](docs/OPERATIONS.md): metrics, tracing, dashboards, load testing, backups, retention
* [Billing](docs/BILLING.md) and [Admin & SSO](docs/ADMIN.md): Stripe, plans, Super Admin, support access, SSO

## Security notes

* Never commit `.env`. CI runs gitleaks, `pip-audit` and `npm audit`.
* Production (`APP_ENV=production`) refuses to start with insecure cookies, a non-HTTPS base URL,
  or the MCP development flags enabled.
* Back up `SECRET_ENCRYPTION_KEYS` separately from database backups. Stored credentials can't be
  decrypted without it.
