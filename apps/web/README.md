# OmniDesk AI — Web

Next.js 16 (App Router, Cache Components) front end for OmniDesk AI: the public landing page, auth flows and the
multi-tenant workspace app. It talks only to its own origin. `/api/*`, `/healthz` and `/readyz` are rewritten to the
FastAPI backend, so the session cookies (`od_at`, `od_rt`, `od_csrf`) stay first-party. The binding contract is
[`docs/API.md`](../../docs/API.md).

## Run locally

```bash
npm install
API_INTERNAL_URL=http://localhost:8000 npm run dev   # http://localhost:3000
```

| Variable | Used | Default |
|---|---|---|
| `API_INTERNAL_URL` | **build time** (rewrites) and, at runtime, the server-side pricing fetch | `http://localhost:8000` |
| `NEXT_PUBLIC_SITE_URL` | canonical URLs, sitemap, OpenGraph | `http://localhost:3000` |
| `NEXT_PUBLIC_DOCS_URL` | "API reference" link in Help | `/api/docs` |

Rewrites are compiled into the build. Set `API_INTERNAL_URL` when you run `npm run build`; the Dockerfile exposes it
as a build argument (default `http://api:8000`).

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` / `build` / `start` | Develop, build (standalone output), serve |
| `npm run lint` | ESLint (Next core-web-vitals + TypeScript + React Compiler rules) |
| `npm run typecheck` | Generate route types and run `tsc --noEmit` |
| `npm run test:e2e` | Playwright: public pages, app shell against a mocked API contract, 360px layout checks; real-stack specs when `E2E_REAL_API=1` |

Playwright uses an installed browser when you set `PLAYWRIGHT_CHANNEL=chrome` (or `msedge`). Without it, run
`npx playwright install chromium` once. The tests build nothing themselves: run `npm run build` first. They start
`next start` on port 3100, or reuse a server that is already running there.

**Real-stack specs** (`e2e/real-stack.spec.ts`) drive the UI against the real API, Mailpit and the demo MCP server:
sign-up and email verification, server registration, test and discovery, tool runs, approvals, execution history,
the audit log, session refresh, workspaces, settings, re-login, and invitations with member-level permissions. They
are skipped unless `E2E_REAL_API=1`:

```bash
E2E_REAL_API=1 PLAYWRIGHT_CHANNEL=chrome npx playwright test real-stack
# optional: MAILPIT_URL (default http://localhost:8025), DEMO_MCP_URL (default http://127.0.0.1:8765/mcp)
```

The demo server URL is plain-http and private, so the API must run with its MCP dev flags enabled.

If another `next start` is serving this directory, build tests into a separate output dir so you don't replace its
chunks: `NEXT_DIST_DIR=.next-e2e npm run build && NEXT_DIST_DIR=.next-e2e npx playwright test`.

## Structure

```
app/(marketing)     landing page: static shell; pricing streams in at request time (cached 5 min on success only)
app/(auth)          login, register, verify-email, forgot/reset password, invite/[token]
app/app             /app → last-used workspace redirect
app/w/[workspaceId] workspace shell + overview, applications, mcp-servers, executions,
                    activity, team, settings, billing, help, [module] (planned modules)
components/ui       shadcn/ui (Radix) primitives
components/*        feature components (app-shell, mcp, overview, team, settings, …)
lib/api             typed fetch client (problem+json → ApiError, CSRF, single-flight refresh), endpoints, types
lib/queries.ts      TanStack Query hooks and keys
lib/stores/ui.ts    Zustand UI state (sidebar, last workspace, widget prefs; safe localStorage)
lib/nav.ts          module registry → sidebar, command palette, planned-module pages
proxy.ts            optimistic cookie check for /app and /w/* (real authz is in the API)
e2e/                Playwright specs and contract fixtures
```

## Conventions

- Server state lives in TanStack Query. Zustand holds UI state only.
- Permissions come from `WorkspaceDetail.permissions`. Disabled actions explain why in a tooltip, and the backend
  still enforces every check.
- Tool output and server-supplied text are untrusted. They render as escaped text or JSON only, and binary content is
  described rather than displayed.
- Unfinished modules show an honest "Planned · Phase N" page. Nothing shows fabricated data.
