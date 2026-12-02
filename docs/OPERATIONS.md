# Operations: observability, performance, backups and data retention

## Metrics (Prometheus)

The API serves Prometheus metrics at `GET /metrics`.

* **With `METRICS_TOKEN` set:** scrapers must send `Authorization: Bearer <token>`.
* **Without a token:** only loopback and private-network clients are served, and in production
  the endpoint answers 404, so a token is required.
* **Behind the bundled Nginx:** `/metrics` is never routed from the internet.

| Metric | Meaning |
|---|---|
| `omnidesk_http_requests_total{method,route,status}` | Requests by route *template* (ids never become labels) |
| `omnidesk_http_request_duration_seconds{method,route}` | Latency histogram |
| `omnidesk_http_requests_in_flight` | Concurrent requests |
| `omnidesk_background_job_runs_total{task,outcome}` / `…_duration_seconds{task}` | Workflow runner, knowledge processing, reminders/alerts, retention |
| `omnidesk_background_runner_heartbeat_timestamp_seconds` | Last loop of the background runner |
| `omnidesk_queue_depth{queue}` | Workflow runs queued/running/waiting/due, documents processing, tool approvals pending |
| `omnidesk_mcp_servers{status}` | Enabled MCP servers by health |
| `omnidesk_build_info{version,environment}` | Running version |

Alert rules ship in `infrastructure/observability/alerts.yml`:

* `ApiDown`
* `HighErrorRate` (more than 5% 5xx)
* `SlowApi` (p95 above 1 s, excluding streaming and AI routes)
* `BackgroundRunnerStalled`
* `WorkflowBacklog`
* `BackgroundJobErrors`

## Tracing (OpenTelemetry)

Set `OTEL_EXPORTER_OTLP_ENDPOINT` (for example `http://localhost:4318`) to export traces over OTLP/HTTP.
Traces cover FastAPI requests, every SQL statement (including the RLS `set_config` call) and outgoing
httpx calls. Log lines written during a request carry `trace_id` and `span_id`. `OTEL_SAMPLE_RATIO`
(default 1.0) lowers the sampling rate for busy production systems.

## Local observability stack

```bash
docker compose --profile observability up -d     # Prometheus :9090, Grafana :3001, Jaeger :16686
# run the API with tracing:
#   OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 npm run dev
```

* Grafana comes with the Prometheus and Jaeger data sources and the **OmniDesk API** dashboard
  (14 panels: traffic, errors, latency, slow routes, background jobs, queues, MCP health, memory).
* Set `GRAFANA_ADMIN_PASSWORD` in `.env`. The default exists only for local use.
* Prometheus scrapes `api:8000` (Docker) and `host.docker.internal:8000` (API running from source).

Verified on 2026-12-01: both scrape targets were up and request counts by route template appeared in
Prometheus. The dashboard loaded, and Jaeger showed request traces with child SQL spans.

## Load testing (k6)

`loadtest/api-load.js` registers throw-away users (reading verification emails from Mailpit), seeds
tasks, then runs two scenarios:

* **Readers:** 20 virtual users cycling through the dashboard, tasks, calendar, documents and
  billing.
* **Writers:** 2 task create/update/delete cycles per second.

AI and other paid external calls are excluded. Run it only against development or staging with
`EMAIL_MODE=mock`:

```bash
docker run --rm -v "$PWD/loadtest:/scripts" grafana/k6:1.3.0 run /scripts/api-load.js \
  -e BASE_URL=http://host.docker.internal:8000 -e MAILPIT_URL=http://host.docker.internal:8025
```

Thresholds: error rate below 1%, read p95 below 500 ms, write p95 below 800 ms.

**Baseline (2026-12-01)**

* **Setup:** one development uvicorn process on a Windows laptop, through Docker NAT, with full
  tracing on, PostgreSQL in Docker.
* **Volume:** 9,525 requests over 3 minutes (about 50 req/s), **0 failures**.
* **Latency:** read p95 481 ms, write p95 435 ms, median 163 ms.
* **Reading the numbers:** they are a floor, not a capacity figure. Production runs several
  workers behind Nginx with tracing sampled.

## Backups and restore drills

```bash
python scripts/backup.py --keep 14          # database (pg_dump custom format) + uploaded files + manifest
python scripts/restore_drill.py             # restores the newest backup into a scratch database and verifies it
```

**What the backup contains:** the manifest records the migration revision, every table's row
count, the number of RLS-protected tables, and SHA-256 checksums.

**What the drill does:**

1. Verifies the checksums.
2. Restores into a temporary database.
3. Compares the revision, all row counts and RLS coverage with the manifest.
4. Unpacks the file archive and counts the files.
5. Drops the scratch database.

It prints the time taken, which is your restore-time baseline. Use `--storage-volume` when the API
runs in Docker with the `storage` volume.

Verified on 2026-12-01: 37 tables and 1,944 rows matched, RLS was on all 29 tenant tables, and 3 of
3 sample files were restored. The drill took 4.9–6.4 s.

**Schedule:**

* Nightly backups, copied off the host to encrypted, versioned object storage.
* A monthly restore drill.
* Keep `SECRET_ENCRYPTION_KEYS` and `JWT_SECRET` in a secret manager, **separately** from backups.
  Encrypted credentials cannot be recovered without the key ring.

**Real restore:** stop the API and the background runner, then `pg_restore` into the target
database (see [DEPLOYMENT.md](DEPLOYMENT.md#backups-and-restore)). Unpack `storage.tar.gz` into
`STORAGE_DIR`, run `alembic upgrade head`, and start the services again. Managed PostgreSQL
should also enable point-in-time recovery.

## Data retention

The background runner purges or minimises old *operational* data at most once per
`RETENTION_INTERVAL_MINUTES` (default 60). Each pass works in bounded batches. User content
(conversations, documents, tasks, memories, workflows) is never purged here; it lives until the
person or workspace deletes it.

| Data | Default |
|---|---|
| Tool / workflow-step arguments and results (the log row stays) | cleared after 30 days |
| Tool execution log rows | 365 days |
| Finished workflow runs (with steps) | 180 days |
| Read notifications / any notification | 90 / 365 days |
| Search history | 180 days |
| Audit log | 730 days (`RETENTION_AUDIT_DAYS=0` keeps it forever) |
| Expired or revoked sessions | 30 days |
| Used/expired email tokens, expired invitations | 7 days |
| Processed Stripe webhook events | 400 days |

## Security checks in CI

`.github/workflows/ci.yml` runs:

* backend lint and tests
* a migration downgrade/upgrade round trip
* web lint, typecheck and build
* Playwright against a mocked API
* **Playwright against the real stack:** API, PostgreSQL, Redis, Mailpit and an MCP server
* `pip-audit`, `npm audit` (high and above) and gitleaks secret scanning
