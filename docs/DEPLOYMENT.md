# Deployment guide

## Local development (Windows, macOS, Linux)

Prerequisites: Docker Desktop (or Docker Engine + Compose v2), Python 3.12+ with
[uv](https://docs.astral.sh/uv/), and Node.js 24.

```bash
python scripts/generate_secrets.py          # creates .env with random secrets
docker compose up -d postgres redis mailpit # infrastructure
cd apps/api
uv sync
uv run alembic upgrade head                 # schema + RLS + plans
uv run uvicorn --factory omnidesk.main:app_factory --reload --port 8000
# second terminal
cd apps/web && npm install && npm run dev   # http://localhost:3000
```

* Mail sent in development (verification, password reset, invitations) appears in Mailpit at
  <http://localhost:8025>.
* If port 5432 is taken or reserved (common on Windows), set `POSTGRES_PORT=55432` in `.env` and
  update the port in `DATABASE_URL` and `DATABASE_SYSTEM_URL`.
* To connect a local test MCP server on `http://127.0.0.1`, set `MCP_ALLOW_HTTP=true` and
  `MCP_ALLOW_PRIVATE_NETWORKS=true` (development only; production refuses to start with these).
* Worker (health sweeps): `uv run celery -A omnidesk.workers.celery_app worker --beat --loglevel=INFO`
  (on Windows add `--pool=solo`).

Run the tests with `cd apps/api && uv run pytest`. They use the `<POSTGRES_DB>_test` database,
which the Postgres init script creates.

## Single host / VPS (Docker Compose)

```bash
git clone <repo> && cd <repo>
python3 scripts/generate_secrets.py
# edit .env: APP_ENV=production, APP_BASE_URL/API_BASE_URL=https://app.example.com,
#            COOKIE_SECURE=true, real SMTP_*, OAuth client ids (optional)
docker compose --profile app --profile proxy up -d --build
```

The `migrate` service runs `alembic upgrade head` before `api` and `worker` start. Nginx listens
on port 80.

### HTTPS

Choose one:
1. **Caddy in front** (simplest): run Caddy on 443 with `reverse_proxy localhost:80`. It obtains
   and renews certificates automatically.
2. **Certbot + Nginx**: obtain certificates with `certbot certonly --webroot`, mount
   `/etc/letsencrypt` into the nginx container, enable the TLS server block in
   `infrastructure/nginx/nginx.conf`, and redirect port 80 to 443.

Then set `COOKIE_SECURE=true` (required in production) so cookies get the `Secure` flag and HSTS
is sent.

### Production checklist

- [ ] `APP_ENV=production` (the API refuses unsafe settings at startup)
- [ ] `DATABASE_URL` uses the least-privilege role; `python -m omnidesk.cli check-config` shows `bypassrls=False`
- [ ] Unique `JWT_SECRET` and `SECRET_ENCRYPTION_KEYS`, stored in a secret manager and **backed up separately from DB backups** (encrypted credentials are unrecoverable without the key ring)
- [ ] Real SMTP with SPF/DKIM for the sending domain
- [ ] `REDIS_URL` set (the in-memory limiter is single-process only)
- [ ] Firewall: only 80/443 public; Postgres and Redis bound to localhost or a private network
- [ ] Outbound egress: allow 443 to the internet and block the metadata service at the host/VPC level as well (defence in depth)
- [ ] Backups scheduled and a restore tested (below)
- [ ] The edge proxy routes `/api/*` **directly** to the API (as `infrastructure/nginx/nginx.conf` does) and overwrites `X-Forwarded-For` with the client address. Per-IP rate limits rely on that header. If `/api` went through the Next.js server instead, every user would share the web server's IP. Never expose port 8000 publicly: the API trusts forwarded headers in production

## Backups and restore

Recommended: `python scripts/backup.py --keep 14` nightly (database + uploaded files + verifiable
manifest) and `python scripts/restore_drill.py` monthly. See [OPERATIONS.md](OPERATIONS.md#backups-and-restore-drills).
The underlying commands, for a manual restore:

```bash
# Nightly logical backup (keep 14 days); run from cron on the host
docker compose exec -T postgres pg_dump -U omnidesk -Fc omnidesk > backups/omnidesk-$(date +%F).dump
find backups -name 'omnidesk-*.dump' -mtime +14 -delete

# Restore into a fresh database
docker compose exec -T postgres createdb -U omnidesk omnidesk_restore
docker compose exec -T postgres pg_restore -U omnidesk -d omnidesk_restore --no-owner < backups/omnidesk-2026-11-28.dump
# then grant the runtime role (the init script does this for the main database):
docker compose exec -T postgres psql -U omnidesk -d omnidesk_restore -c "GRANT USAGE ON SCHEMA public TO omnidesk_app"
cd apps/api && DB_APP_ROLE=omnidesk_app MIGRATION_DATABASE_URL=... uv run alembic upgrade head  # re-applies grants idempotently if needed
```

Copy backups off the host (object storage with versioning). Redis holds only ephemeral data (rate
limits, queues) and does not need backups.

## Migration path

| Stage | Change |
|---|---|
| Managed services | Point `DATABASE_URL` at managed PostgreSQL (with pgvector) and `REDIS_URL` at managed Redis; keep the two-role setup |
| Horizontal scale | Run more `api`/`worker` replicas behind a load balancer; all processes are stateless |
| Kubernetes | One Deployment each for web, api, worker; a Job for `alembic upgrade head`; secrets from the platform's secret store; NetworkPolicies that deny egress to metadata/private ranges |
| Secrets | Swap `DatabaseSecretStore` for a Vault/KMS-backed `SecretStore` implementation |
