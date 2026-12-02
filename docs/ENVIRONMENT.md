# Environment variables

All variables are read by `apps/api/src/omnidesk/core/config.py` (pydantic-settings). Values come
from the process environment, then from the repository `.env`. Template: [`.env.example`](../.env.example).

## Required

| Variable | Description |
|---|---|
| `JWT_SECRET` | ≥ 32 random characters. Signs access tokens and the OAuth state cookie |
| `SECRET_ENCRYPTION_KEYS` | Key ring `kid:base64(32 bytes)[,kid:…]`; the first key is active. **Losing it makes stored credentials unrecoverable** |
| `DATABASE_URL` | Runtime connection as the least-privilege role, e.g. `postgresql+asyncpg://omnidesk_app:…@host:5432/omnidesk` |
| `DATABASE_SYSTEM_URL` | Schema-owner connection (migrations and audited cross-tenant operations) |
| `POSTGRES_PASSWORD`, `OMNIDESK_APP_DB_PASSWORD` | Used by Docker Compose to initialise the database roles |

## Application

| Variable | Default | Description |
|---|---|---|
| `APP_ENV` | `development` | `development`, `test` or `production` (production enforces safe settings) |
| `APP_BASE_URL` | `http://localhost:3000` | Public web URL (email links, OAuth redirects back to the app) |
| `API_BASE_URL` | `http://localhost:3000` | Public URL serving `/api` (OAuth callback URLs) |
| `CORS_ORIGINS` | empty | Comma-separated; leave empty when the web app proxies `/api` |
| `REGISTRATION_OPEN` | `true` | Allow new sign-ups |
| `AUTH_REQUIRE_EMAIL_VERIFICATION` | `true` | Block login until the email is verified |
| `COOKIE_SECURE` | `false` | Must be `true` behind HTTPS |
| `PLATFORM_ADMIN_EMAILS` | empty | Emails flagged as platform admins at sign-up |
| `DEFAULT_PLAN_KEY` | `free` | Plan assigned to new workspaces |
| `DB_APP_ROLE` | `omnidesk_app` | Runtime role that migrations grant privileges to |
| `REDIS_URL` | empty | Required in production (rate limits, Celery broker) |
| `LOG_LEVEL` | `INFO` | |

## Email

One switch, `EMAIL_MODE`, decides where verification, password-reset and invitation emails go:

| `EMAIL_MODE` | Behaviour | Settings used |
|---|---|---|
| `mock` (default) | Every email is caught by the local **Mailpit** inbox at <http://localhost:8025>; nothing reaches real inboxes. The web app shows a "Test mode" note linking there. | `MOCK_SMTP_HOST` (`localhost`), `MOCK_SMTP_PORT` (`1025`), `MOCK_INBOX_URL` |
| `real` | Emails are delivered to the address each person registered with. Required in production. | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_STARTTLS` (port 587) or `SMTP_SSL` (port 465), `EMAIL_FROM` |

`EMAIL_FROM` must be an address your provider allows you to send from. With `EMAIL_MODE=real`
the API refuses to start if the SMTP username or password is missing.

**Gmail for testing real delivery** (~500 emails/day): turn on 2-Step Verification, create an
App Password at <https://myaccount.google.com/apppasswords>, then set `SMTP_HOST=smtp.gmail.com`,
`SMTP_PORT=587`, `SMTP_STARTTLS=true`, `SMTP_USERNAME=you@gmail.com`, `SMTP_PASSWORD=<app password>`,
`EMAIL_FROM=OmniDesk AI <you@gmail.com>`. For production, use a transactional provider (Brevo,
Resend, Postmark, Amazon SES) with SPF/DKIM on your own domain.

Check delivery any time with `cd apps/api && uv run python -m omnidesk.cli send-test-email you@example.com`.

## Social login and app connections (optional)

| Variable | Used for |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | "Sign in with Google" and connecting Gmail, Google Calendar, Drive and Sheets |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | "Sign in with GitHub" and connecting GitHub |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | Connecting LinkedIn |
| `CONNECTOR_TIMEOUT_SECONDS` (`20`), `CONNECTOR_MAX_RESULT_BYTES` (`262144`) | Provider call timeout and stored result cap |

A sign-in button or a Connect button works only when both values for that provider are set;
otherwise the app shows "Setup needed". Telegram needs no server configuration: each person pastes
their own bot token from @BotFather.

Redirect URIs to register with each provider (`{API_BASE_URL}` is e.g. `http://localhost:3000`):

* **Google Cloud** (OAuth client of type "Web application"): `{API_BASE_URL}/api/v1/auth/oauth/google/callback`
  and `{API_BASE_URL}/api/v1/connections/oauth/google/callback`. Enable the Gmail, Google Calendar,
  Google Drive and Google Sheets APIs, and add your test users on the OAuth consent screen while
  the app is in testing.
* **GitHub** (OAuth App): set the *Authorization callback URL* to `{API_BASE_URL}/api/v1/` — GitHub
  accepts any redirect under it, so one app serves both sign-in and connections.
* **LinkedIn** (developer app, *Auth* tab): `{API_BASE_URL}/api/v1/connections/oauth/linkedin/callback`;
  add the products "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn".

## AI assistant

The assistant talks to any **OpenAI-compatible** Chat Completions API. The default is Google Gemini
(free key at <https://aistudio.google.com/apikey>); Groq, OpenRouter or a local Ollama work by changing
the base URL, key and model.

| Variable | Default | Description |
|---|---|---|
| `AI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai/` | Provider endpoint (Ollama: `http://localhost:11434/v1/`) |
| `AI_API_KEY` | empty | Provider key. Empty = the assistant shows "not switched on" (use any value for Ollama) |
| `AI_MODEL` | `gemini-3.5-flash-lite` | Model id at that provider |
| `AI_FALLBACK_MODELS` | empty | Comma-separated models tried when the main one is overloaded (HTTP 5xx) |
| `AI_REASONING_EFFORT` | empty | Optional `low` / `medium` / `high` where the provider supports it |
| `AI_MAX_TOKENS` | empty | Optional output cap per request |
| `ASSISTANT_MAX_TOOL_ROUNDS` | `8` | Model requests allowed per message before the assistant stops |
| `ASSISTANT_MAX_TOOLS` | `100` | Tools offered per request |

Usage is capped per workspace by the plan's `ai_credits_monthly` (one credit = one model request).
For offline end-to-end testing without a key, run `uv run python scripts/fake_llm_server.py` and start
the API with `AI_API_KEY=fake AI_BASE_URL=http://127.0.0.1:8899/v1/`.

## Knowledge base

| Variable | Default | Description |
|---|---|---|
| `STORAGE_DIR` | `<repo>/data/storage` (`/app/data/storage` in Docker) | Where uploaded files are kept. Back it up together with the database |
| `KNOWLEDGE_MAX_UPLOAD_MB` | `20` | Largest file accepted |
| `AI_EMBEDDING_MODEL` | `gemini-embedding-001` | Embedding model at the AI provider (768-dimension vectors). Without `AI_API_KEY`, search falls back to keyword-only |

## Billing (Stripe)

| Variable | Default | Description |
|---|---|---|
| `STRIPE_SECRET_KEY` | – | `sk_test_…` or `sk_live_…`. Without it (and the webhook secret) billing is read-only and checkout returns `503 billing_disabled` |
| `STRIPE_WEBHOOK_SECRET` | – | `whsec_…` from the Stripe dashboard webhook endpoint, or printed by `stripe listen` |
| `STRIPE_API_BASE` | `https://api.stripe.com` | Stripe API base URL |
| `STRIPE_WEBHOOK_TOLERANCE_SECONDS` | `300` | Maximum age of a webhook signature |

After setting the keys run `uv run python -m omnidesk.cli stripe-sync` once to create the Stripe products
and monthly prices for the paid plans. Webhook endpoint: `{API}/api/v1/billing/stripe/webhook` — locally
`stripe listen --forward-to localhost:8000/api/v1/billing/stripe/webhook`. See [BILLING.md](BILLING.md).

## Enterprise SSO and administration

Single sign-on needs no environment variables: each workspace owner configures their OpenID Connect
provider in Settings, and the redirect URI is `{API_BASE_URL}/api/v1/auth/sso/callback`. Domain
verification uses public DNS (TXT records). Platform administrators come from `PLATFORM_ADMIN_EMAILS`
(at sign-up) or `uv run python -m omnidesk.cli make-admin you@example.com`. See [ADMIN.md](ADMIN.md).

## Observability and data retention

| Variable | Default | Description |
|---|---|---|
| `METRICS_ENABLED` | `true` | Serve Prometheus metrics at `/metrics` |
| `METRICS_TOKEN` | – | Bearer token scrapers must send. Without it `/metrics` is served only to loopback/private clients, and never in production |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | – | e.g. `http://localhost:4318`; turns on OpenTelemetry tracing (FastAPI, SQL, httpx) |
| `OTEL_SERVICE_NAME` / `OTEL_SAMPLE_RATIO` | `omnidesk-api` / `1.0` | Trace service name and sampling ratio |
| `RETENTION_ENABLED` | `true` | Run the retention purge from the background runner |
| `RETENTION_INTERVAL_MINUTES` | `60` | How often it runs |
| `RETENTION_*_DAYS` | see [OPERATIONS.md](OPERATIONS.md#data-retention) | Per-data-type retention (`RETENTION_AUDIT_DAYS=0` keeps audit logs forever) |
| `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` | `admin` / `change-me-grafana` | Grafana login for `docker compose --profile observability` — change the password |

## Workflow automation

| Variable | Default | Description |
|---|---|---|
| `WORKFLOW_RUNNER_ENABLED` | `true` | Run the workflow runner inside the API process (so `npm run dev` runs everything). Safe with several API processes: runs are claimed with row locks and leases |
| `WORKFLOW_RUNNER_INTERVAL_SECONDS` | `2` | How often the runner checks for due schedules, delays and retries (new runs start immediately) |

## MCP Gateway

| Variable | Default | Description |
|---|---|---|
| `MCP_ALLOW_HTTP` | `false` | Allow `http://` server URLs (development only) |
| `MCP_ALLOW_PRIVATE_NETWORKS` | `false` | Allow private/loopback hosts (development only; metadata endpoints stay blocked) |
| `MCP_DEFAULT_TIMEOUT_SECONDS` / `MCP_MAX_TIMEOUT_SECONDS` | `30` / `120` | Per-server timeout bounds |
| `MCP_MAX_RESULT_BYTES` | `262144` | Stored and returned tool output cap |
| `MCP_EXECUTION_RATE_PER_MINUTE` | `60` | Per-workspace tool-call rate |
| `MCP_MAX_CONCURRENT_EXECUTIONS` | `5` | Per-workspace concurrent tool calls |
| `MCP_CIRCUIT_FAILURE_THRESHOLD` / `MCP_CIRCUIT_OPEN_SECONDS` | `5` / `60` | Circuit breaker |
| `MCP_HEALTH_CHECK_INTERVAL_SECONDS` | `300` | Background health sweep interval |

## Web app

| Variable | Description |
|---|---|
| `API_INTERNAL_URL` | Where the Next.js server proxies `/api/*` (e.g. `http://api:8000` in Compose) |
| `NEXT_PUBLIC_APP_URL` | Public URL used for metadata and canonical links |

## Tests

`TEST_DATABASE_URL` and `TEST_DATABASE_SYSTEM_URL` override the derived `<db>_test` URLs (used in CI).
