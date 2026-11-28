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

`SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_STARTTLS`, `EMAIL_FROM`. When
`SMTP_HOST` is empty, emails are logged instead of sent (development only).

## Social login (optional)

`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`. A provider
appears in the UI only when both its values are set. Register these redirect URIs:
`{API_BASE_URL}/api/v1/auth/oauth/google/callback` and `…/github/callback`.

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
