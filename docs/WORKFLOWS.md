# Workflow Automation — design and API contract

Workflows are saved automations: a **trigger** (manual, schedule or webhook) followed by a graph of
**steps** (app/MCP actions, AI, conditions, HTTP requests, delays, human approval, email notification,
data shaping). They run in the background, durably, as their **owner** (the person who created them),
using the owner's own app connections and permissions — exactly like the assistant and agents.

## Safety model

* Every action step goes through the same deterministic path as manual and assistant calls
  (`McpService.request_execution`): tool policy, schema validation, quotas, rate limits, approvals,
  execution log (`source: "workflow"`) and audit. A step can additionally force approval.
* **Exactly-once side effects.** The step's execution id is committed *before* the action runs. If the
  process dies mid-step, the run resumes from the saved execution instead of calling the tool again.
  Write actions are never retried automatically; read-only/idempotent ones are.
* **Duplicate triggers create one run.** Each run has a `trigger_key` (schedule slot, or the webhook
  `Idempotency-Key` header), unique per workflow.
* **Durable.** Runs, steps, delays and approvals live in PostgreSQL. A runner claims due runs with
  `FOR UPDATE SKIP LOCKED` and a lease, so several API processes never run the same run twice, and a
  crashed runner's work is picked up after its lease expires.
* Outbound HTTP steps use the SSRF-guarded transport (same egress policy as the MCP gateway).
* HTTP credentials are stored encrypted (`SecretStore`), never returned by the API, never exported.

## Graph format

```json
{
  "nodes": [
    { "id": "trigger", "type": "trigger", "position": { "x": 0, "y": 0 },
      "label": "Every weekday at 9:00", "config": { "kind": "schedule", "schedule": { "mode": "daily", "time": "09:00", "weekdays": [0,1,2,3,4], "timezone": "Asia/Kolkata" } } },
    { "id": "prs", "type": "tool", "position": { "x": 0, "y": 140 }, "label": "Open pull requests",
      "config": { "tool_key": "app:github/list_pull_requests", "arguments": { "repo": "acme/web" }, "require_approval": false },
      "retry": { "max_attempts": 3, "backoff_seconds": 30 } }
  ],
  "edges": [ { "id": "e1", "source": "trigger", "target": "prs", "source_handle": null } ]
}
```

Rules: exactly one `trigger` node (id `trigger`), no cycles, at most 50 nodes, node ids match
`^[a-z][a-z0-9_]{0,39}$`, every non-trigger node reachable from the trigger. `condition` nodes have two
outgoing handles, `"true"` and `"false"`; every other node uses `source_handle: null`.
`label` (≤ 80 chars) and `retry` are optional on every non-trigger node
(`retry.max_attempts` 1–5, default 1; `retry.backoff_seconds` 1–3600, default 10; backoff doubles each attempt).

### Node types and `config`

| `type` | Config | Output (`steps.<id>…`) |
|---|---|---|
| `trigger` | `kind`: `manual` \| `schedule` \| `webhook`. For `schedule`: `schedule` = `{ "mode": "interval", "every_minutes": 5–10080 }` or `{ "mode": "daily", "time": "HH:MM", "weekdays": [0–6] (0 = Monday; empty/omitted = every day), "timezone": IANA name }` | the trigger input (below) |
| `tool` | `tool_key` (`app:<connector>/<action>` or `mcp:<server_slug>/<tool>`, from `GET …/workflows/tool-options`), `arguments` (object; values may contain templates), `require_approval` (bool, default false) | `{ "data": <structured result>, "text": <text result>, "execution_id" }` |
| `ai` | `prompt` (template, required), `system` (optional), `output`: `text` \| `json` | `{ "text": "…", "json": <parsed object or null> }` |
| `condition` | `left`, `operator`, `right` (templates) | `{ "result": true/false }` — follows the matching handle |
| `filter` | same as `condition` | `{ "result": … }` — when false, everything after it is skipped (not an error) |
| `transform` | `fields`: `[{ "key": "name", "value": "<template>" }]` (1–30) | `{ "<key>": <value>, … }` |
| `http` | `method` (`GET POST PUT PATCH DELETE`), `url` (template), `headers` (object), `body` (template string; sent as JSON when it parses as JSON), `timeout_seconds` (1–60, default 20), `fail_on_error` (bool, default true), `secret_header` (optional `{ "name": "Authorization", "value": "Bearer …" }` — write-only; read back as `{ "name", "has_value": true, "hint": "••••abcd" }`) | `{ "status": 200, "headers": {…}, "body": <JSON or text> }` |
| `delay` | `seconds` (1–604800) | `{ "waited_seconds": n }` |
| `approval` | `message` (template) — the owner approves or rejects in the run view | `{ "approved_by": {…}, "decided_at": "…" }` |
| `notify` | `subject`, `body` (templates) — email to the workflow owner (honours `EMAIL_MODE`) | `{ "sent_to": "…" }` |
| `output` | `value` (template) — becomes the run's result | `{ "value": … }` |

Condition operators: `equals`, `not_equals`, `contains`, `not_contains`, `greater_than`, `less_than`,
`is_empty`, `is_not_empty`, `is_true`, `is_false` (`right` is ignored for the last four).

Planned (not in this release): app-event triggers (e.g. "new Gmail message") and `loop` nodes.

### Templates

Any string value in `config` can reference data with `{{ path }}`:

* `{{trigger.<path>}}` — the trigger input: manual runs get the JSON you pass; webhooks get
  `{ "body": …, "query": {…}, "headers": {…} }`; schedules get `{ "scheduled_for": "<ISO time>" }`.
* `{{steps.<node_id>.<path>}}` — an earlier step's output, e.g. `{{steps.prs.data.pull_requests}}`.
* `{{run.id}}`, `{{run.started_at}}`, `{{now}}`.

Paths use dots and numeric indexes (`steps.prs.data.pull_requests.0.title`). If a value is exactly one
template, the referenced value keeps its type (list, number, object); otherwise it is inserted as text
(objects/lists as JSON). A missing path resolves to empty (`null` alone, `""` inside text).
Action arguments are coerced to the tool's schema types where unambiguous (`"5"` → `5`, `"true"` → `true`).

## Runs

Run `status`: `queued` → `running` → `succeeded` | `failed` | `cancelled`, or `waiting` (approval or
delay) in between. Step `status`: `running`, `waiting`, `succeeded`, `failed`, `skipped`, `cancelled`.
Progress is live: the run view polls `GET …/workflow-runs/{run_id}` (about once per second while active).

Cancelling stops the run before its next step; an in-flight HTTP request, AI call or delay is
interrupted. An in-flight app/MCP action is allowed to finish (it may already have taken effect), and a
pending approval for it is rejected.

Each run counts against the plan's `workflow_runs_monthly`. AI steps count against
`ai_credits_monthly` (one credit per AI request), like the assistant.

## API — `/api/v1/workspaces/{workspace_id}/…`

Permission `workflows.create` (owner, admin, member). Workflows are **private to their owner**: other
members can't see, run or trigger them (they would act with the owner's accounts).

### Objects

`WorkflowSummary`
```json
{ "id": "…", "name": "Weekly dev report", "description": "", "enabled": true, "trigger_kind": "schedule",
  "trigger_summary": "Every weekday at 09:00 (Asia/Kolkata)", "next_run_at": "…", "version": 4,
  "valid": true, "last_run": { "id": "…", "status": "succeeded", "created_at": "…" } | null,
  "run_count": 12, "created_at": "…", "updated_at": "…" }
```
`WorkflowDetail` = `WorkflowSummary` + `{ "graph": Graph, "issues": [Issue], "webhook_url": "https://…/api/v1/hooks/workflows/<id>/<token>" | null }`
(`webhook_url` only when the trigger kind is `webhook`).

`Issue`: `{ "node_id": "prs" | null, "field": "config.tool_key" | null, "message": "…" }`.
A workflow with issues can be saved as a draft but can't be enabled or run (`422 workflow_invalid`, with `errors` = issues).

`WorkflowRun`
```json
{ "id": "…", "workflow_id": "…", "workflow_name": "…", "version": 4, "status": "waiting",
  "trigger": "manual | schedule | webhook", "input": {…}, "output": … | null,
  "error": { "code": "…", "message": "…", "node_id": "…" } | null,
  "created_at": "…", "started_at": "…" | null, "finished_at": "…" | null }
```
`WorkflowRunDetail` = `WorkflowRun` + `{ "graph": Graph (the run's version), "steps": [Step] }`

`Step`
```json
{ "id": "…", "node_id": "prs", "node_type": "tool", "status": "succeeded", "attempt": 1,
  "input": {…resolved config…}, "output": … | null, "error": { "code", "message" } | null,
  "waiting_for": "approval | action_approval | delay | retry" | null, "resume_at": "…" | null,
  "execution": Execution | null, "started_at": "…", "finished_at": "…" | null }
```
`retry` means the step failed with a temporary error and will run again at `resume_at` (attempt shown in
`attempt`; `error` holds the last failure). For `waiting_for: "action_approval"`, approve/reject with the existing
`POST …/mcp/executions/{execution_id}/approve|reject`; the run resumes automatically.

### Endpoints

| Method & path | Body | Success |
|---|---|---|
| `GET /workflows` | – | `200 [WorkflowSummary]` (own workflows, newest first) |
| `POST /workflows` | `{ name, description?, graph? , template_key? }` | `201 WorkflowDetail` (new workflows start **disabled**; default graph = manual trigger only) |
| `GET /workflows/templates` | – | `200 [{ key, name, description, apps: ["GitHub","Gmail"], graph }]` |
| `GET /workflows/tool-options` | – | `200 [AgentToolOption]` (same shape as agents: `key, title, app, description, read_only, needs_approval`) plus `input_schema` |
| `POST /workflows/import` | `{ document }` (an export document) | `201 WorkflowDetail` (disabled; secrets not included) |
| `GET /workflows/{id}` | – | `200 WorkflowDetail` |
| `PATCH /workflows/{id}` | `{ name?, description?, graph?, enabled? }` | `200 WorkflowDetail`. Changing `graph` creates a new version. Enabling an invalid workflow → `422 workflow_invalid` |
| `DELETE /workflows/{id}` | – | `204` (runs, versions and stored secrets are deleted) |
| `GET /workflows/{id}/export` | – | `200` JSON attachment `{ "format": "omnidesk.workflow/v1", name, description, graph }` (secret values removed) |
| `GET /workflows/{id}/versions` | – | `200 [{ version, created_at, created_by, node_count }]` |
| `POST /workflows/{id}/versions/{version}/restore` | – | `200 WorkflowDetail` (copies that graph as a new version) |
| `POST /workflows/{id}/webhook/rotate` | – | `200 WorkflowDetail` (new URL; the old one stops working) |
| `POST /workflows/{id}/runs` | `{ input?: object }` | `201 WorkflowRun` — manual/test run; works while disabled; `402 plan_limit`; `422 workflow_invalid` |
| `GET /workflows/{id}/runs?limit&cursor` | – | `200 Page<WorkflowRun>` |
| `GET /workflow-runs/{run_id}` | – | `200 WorkflowRunDetail` |
| `POST /workflow-runs/{run_id}/cancel` | – | `200 WorkflowRun` (`409 not_active` if already finished) |
| `POST /workflow-runs/{run_id}/steps/{step_id}/approve` | – | `200 WorkflowRunDetail` (approval nodes only) |
| `POST /workflow-runs/{run_id}/steps/{step_id}/reject` | – | `200 WorkflowRunDetail` (the run fails with `rejected`) |

### Webhook trigger (public)

`POST /api/v1/hooks/workflows/{workflow_id}/{token}` — no login; the secret token in the URL is the
credential. JSON body ≤ 256 KB. Optional `Idempotency-Key` header: a repeated key returns the existing
run instead of starting another. Responses: `202 { "run_id", "status", "duplicate": false|true }`;
`404` for an unknown workflow or wrong token (indistinguishable); `409 workflow_disabled`;
`429 rate_limited` (60 per minute per workflow); `402 plan_limit`.
