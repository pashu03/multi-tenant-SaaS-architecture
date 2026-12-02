# AI Memory, Tasks, Calendar & Notifications — design and API contract

All four are workspace data under row-level security. Memory and notifications are always personal
(only their owner sees them). Tasks and calendar events are `private` (owner only) or `workspace`.
Base path: `/api/v1/workspaces/{workspace_id}`. Permission `workspace.read` unless stated.

## AI Memory

Facts the assistant should remember about the person in this workspace (preferences, role, projects,
recurring responsibilities). Enabled memories are added to the assistant's and agents' instructions
(bounded: newest 30, at most 4 000 characters), clearly marked as "remembered by the person".

* **Never stores secrets**: content that looks like a password, API key, token, private key or card
  number is refused (`422 sensitive_content`).
* Agent-specific memories (`agent_id` set) are used only when that agent runs.
* A global switch turns memory off without deleting anything.

`Memory`: `{ id, kind: "preference|profile|project|responsibility|note", content, enabled, source: "manual|suggested", agent_id: uuid|null, created_at, updated_at }`

| Method & path | Body | Success |
|---|---|---|
| `GET /memories` | – | `200 { "enabled": bool, "items": [Memory] }` |
| `POST /memories` | `{ kind, content (1–1000), agent_id? , source? }` | `201 Memory` (`422 sensitive_content`, `402 plan_limit` above 200 memories) |
| `PATCH /memories/{id}` | `{ kind?, content?, enabled? }` | `200 Memory` |
| `DELETE /memories/{id}` | – | `204` |
| `DELETE /memories` | – | `204` (deletes all of the caller's memories in this workspace) |
| `PATCH /memories/settings` | `{ enabled }` | `200 { "enabled": bool }` |
| `GET /memories/export` | – | `200` JSON attachment |
| `POST /memories/suggest` | `{ conversation_id }` | `200 { "suggestions": [{ kind, content }] }` — AI proposes up to 5 durable facts from one of the caller's assistant conversations; nothing is saved until the person adds them. 1 AI credit. `503 assistant_not_configured` |

## Tasks

`Task`
```json
{ "id": "…", "title": "Prepare Q4 deck", "description": "…", "status": "todo|in_progress|blocked|done",
  "priority": "low|medium|high|urgent", "due_at": "…"|null, "remind_at": "…"|null,
  "assignee": { "id", "full_name" } | null, "created_by": { "id", "full_name" }, "visibility": "private|workspace",
  "position": 1024.0, "source": { "type": "manual|ai|email|github|workflow", "url": "…"|null, "label": "…"|null },
  "overdue": false, "completed_at": "…"|null, "created_at": "…", "updated_at": "…" }
```

| Method & path | Body | Success |
|---|---|---|
| `GET /tasks?status=&assignee=me&q=&due=overdue|today|week` | – | `200 [Task]` (visible: workspace tasks + own private + assigned to me), ordered by status, position |
| `POST /tasks` | `{ title, description?, status?, priority?, due_at?, remind_at?, assignee_id?, visibility?, source? }` | `201 Task` (assignee must be a workspace member: `422 invalid_assignee`) |
| `PATCH /tasks/{id}` | any field above | `200 Task` (moving to `done` sets `completed_at`) |
| `DELETE /tasks/{id}` | – | `204` (creator, assignee or owner/admin) |
| `POST /tasks/reorder` | `{ "moves": [{ id, status, position }] }` | `200 [Task]` (kanban drag & drop) |
| `POST /tasks/suggest` | `{ text }` (e.g. an email or meeting notes, ≤ 20 000 chars) | `200 { "suggestions": [{ title, description, priority, due_at|null }] }` — nothing saved; 1 AI credit |

Reminders: when `remind_at` passes, the assignee (or creator) gets a `task_due` notification (and an
email if their preferences say so), once.

## Calendar

Shows OmniDesk events together with the caller's connected Google Calendar (read-only fetch through
the Google Calendar connection's `list_events` action), in the caller's time zone.

`CalendarEvent`
```json
{ "id": "…", "source": "omnidesk|google", "title": "…", "description": "…", "location": "…",
  "start": "ISO", "end": "ISO", "all_day": false, "visibility": "private|workspace",
  "url": "https://calendar.google.com/…"|null, "editable": true, "conflicts_with": ["…ids"] }
```

| Method & path | Body | Success |
|---|---|---|
| `GET /calendar/events?start=&end=&sources=omnidesk,google` | – | `200 { "events": [CalendarEvent], "sources": [{ "source": "google", "status": "ok|error|not_connected", "error"? }] }` (range ≤ 62 days) |
| `POST /calendar/events` | `{ title, description?, location?, start, end, all_day?, visibility?, target: "omnidesk"|"google" }` | `201 { "event": CalendarEvent } ` for OmniDesk; for `google` → `202 { "execution": Execution }` (goes through the Google Calendar `create_event` action and its approval policy) |
| `PATCH /calendar/events/{id}` | fields | `200 { "event" }` (OmniDesk events only) |
| `DELETE /calendar/events/{id}` | – | `204` |
| `POST /calendar/availability` | `{ start_date, end_date, duration_minutes (15–480), working_hours?: { start: "09:00", end: "18:00" }, weekdays?: [0-6], sources? }` | `200 { "slots": [{ start, end }], "timezone": "…" }` (first 20 free slots, skipping conflicts) |

`conflicts_with`: ids of other returned events overlapping this one (all-day events don't conflict).
All-day events use Google's convention: `start` is midnight UTC of the first day and `end` is midnight UTC
of the day after the last day (exclusive); the API normalises them to this form.

## Notifications

`Notification`: `{ id, kind, title, body, link: "/w/…"|null, read: bool, created_at }`

Kinds: `approval_requested` (an action waits for your approval), `workflow_failed`, `workflow_waiting`
(a workflow waits for your approval), `task_due`, `task_assigned`, `integration_alert` (an MCP server
became unhealthy — sent to owners/admins), `knowledge_failed`, `system`.

| Method & path | Body | Success |
|---|---|---|
| `GET /notifications?unread=true&limit=&cursor=` | – | `200 Page<Notification>` |
| `GET /notifications/count` | – | `200 { "unread": n }` |
| `POST /notifications/{id}/read` | – | `204` |
| `POST /notifications/read-all` | – | `204` |
| `DELETE /notifications/{id}` | – | `204` |
| `GET /notifications/preferences` | – | `200 { "<kind>": { "in_app": bool, "email": bool }, … }` |
| `PATCH /notifications/preferences` | partial map of the same shape | `200` full map |

Defaults: everything in-app; email on for `approval_requested`, `workflow_failed`, `task_due`,
`task_assigned`. Emails follow `EMAIL_MODE`. The web app polls `GET /notifications/count` every 30 s.
