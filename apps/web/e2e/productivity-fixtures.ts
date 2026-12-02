import type { Page, Route } from "@playwright/test";
import type {
  AppNotification,
  CalendarEvent,
  Execution,
  Memory,
  NotificationPreferences,
  Task,
} from "../lib/api/types";
import { user, WS_ID } from "./fixtures";

/*
 * Stateful mock of the AI memory, tasks, calendar and notifications API (docs/PRODUCTIVITY.md).
 * Test double only. Register AFTER mockApi(): Playwright matches the most recently registered route first.
 * The mocked user's time zone is UTC, so dates below are computed in UTC.
 */

const NOW = new Date();
const ISO_NOW = NOW.toISOString();
const WS = `/workspaces/${WS_ID}`;
export const TEAMMATE = { id: "0190e0e0-0000-7000-8000-0000000000u2", full_name: "Ana Teammate" };

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

function empty(route: Route) {
  return route.fulfill({ status: 204, body: "" });
}

/** Monday of the current UTC week, as YYYY-MM-DD. */
export function mondayUtc(): string {
  const d = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), NOW.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export function plusDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function task(over: Partial<Task> & Pick<Task, "id" | "title">): Task {
  return {
    description: "",
    status: "todo",
    priority: "medium",
    due_at: null,
    remind_at: null,
    assignee: null,
    created_by: { id: user.id, full_name: user.full_name },
    visibility: "workspace",
    position: 1024,
    source: { type: "manual", url: null, label: null },
    overdue: false,
    completed_at: null,
    created_at: ISO_NOW,
    updated_at: ISO_NOW,
    ...over,
  };
}

function notification(over: Partial<AppNotification> & Pick<AppNotification, "id" | "title">): AppNotification {
  return { kind: "system", body: "", link: null, read: false, created_at: ISO_NOW, ...over };
}

function memory(over: Partial<Memory> & Pick<Memory, "id" | "content">): Memory {
  return {
    kind: "preference",
    enabled: true,
    source: "manual",
    agent_id: null,
    created_at: ISO_NOW,
    updated_at: ISO_NOW,
    ...over,
  };
}

const SENSITIVE = /password|api[_ -]?key|secret|token/i;

export interface ProductivityState {
  notifications: AppNotification[];
  preferences: NotificationPreferences;
  tasks: Task[];
  events: CalendarEvent[];
  googleStatus: "ok" | "error" | "not_connected";
  memories: Memory[];
  memoryEnabled: boolean;
  calls: { method: string; path: string; body: unknown }[];
  eventQueries: URLSearchParams[];
  /** Pretend the AI provider is missing for /tasks/suggest. */
  assistantMissing: boolean;
  googleExecution: Execution | null;
}

export async function mockProductivityApi(page: Page, options: { googleStatus?: ProductivityState["googleStatus"] } = {}) {
  const monday = mondayUtc();
  const yesterday = new Date(NOW.getTime() - 86_400_000).toISOString();
  const state: ProductivityState = {
    notifications: [
      notification({
        id: "n1",
        kind: "approval_requested",
        title: "Approve: create GitHub issue",
        body: "The assistant wants to run github.create_issue.",
        link: `/w/${WS_ID}/executions?execution=exec-1`,
      }),
      notification({
        id: "n2",
        kind: "task_due",
        title: "Reminder: Send the Q4 deck",
        body: "Task reminder.",
        link: `/w/${WS_ID}/tasks?task=t-deck`,
      }),
      notification({ id: "n3", kind: "workflow_failed", title: "Workflow “Daily digest” failed", read: true }),
    ],
    preferences: {
      approval_requested: { in_app: true, email: true },
      workflow_failed: { in_app: true, email: true },
      workflow_waiting: { in_app: true, email: false },
      task_due: { in_app: true, email: true },
      task_assigned: { in_app: true, email: true },
      integration_alert: { in_app: true, email: false },
      knowledge_failed: { in_app: true, email: false },
      system: { in_app: true, email: false },
    },
    tasks: [
      task({
        id: "t-deck",
        title: "Send the Q4 deck",
        priority: "urgent",
        due_at: yesterday,
        overdue: true,
        position: 1024,
        assignee: { id: user.id, full_name: user.full_name },
      }),
      task({ id: "t-review", title: "Review pricing page", priority: "high", position: 2048 }),
      task({
        id: "t-bug",
        title: "Fix login redirect",
        status: "in_progress",
        priority: "medium",
        position: 1024,
        source: { type: "github", url: "https://github.com/acme/app/issues/42", label: "acme/app#42" },
      }),
      task({ id: "t-done", title: "Book venue", status: "done", priority: "low", completed_at: ISO_NOW }),
    ],
    events: [
      {
        id: "e-design",
        source: "omnidesk",
        title: "Design review",
        description: "Walk through the new dashboard.",
        location: "Room 4",
        start: `${plusDays(monday, 1)}T10:00:00Z`,
        end: `${plusDays(monday, 1)}T11:00:00Z`,
        all_day: false,
        visibility: "workspace",
        url: null,
        editable: true,
        conflicts_with: ["g-call"],
      },
      {
        id: "g-call",
        source: "google",
        title: "Customer call",
        description: "",
        location: "",
        start: `${plusDays(monday, 1)}T10:30:00Z`,
        end: `${plusDays(monday, 1)}T11:30:00Z`,
        all_day: false,
        visibility: "private",
        url: "https://calendar.google.com/calendar/event?eid=abc",
        editable: false,
        conflicts_with: ["e-design"],
      },
      {
        id: "e-offsite",
        source: "omnidesk",
        title: "Team offsite",
        description: "",
        location: "",
        start: `${plusDays(monday, 2)}T00:00:00Z`,
        end: `${plusDays(monday, 3)}T00:00:00Z`,
        all_day: true,
        visibility: "workspace",
        url: null,
        editable: true,
        conflicts_with: [],
      },
    ],
    googleStatus: options.googleStatus ?? "ok",
    memories: [
      memory({ id: "m1", kind: "preference", content: "Prefers short, bullet-point answers." }),
      memory({ id: "m2", kind: "project", content: "Leads the Q4 pricing launch.", source: "suggested" }),
    ],
    memoryEnabled: true,
    calls: [],
    eventQueries: [],
    assistantMissing: false,
    googleExecution: null,
  };
  let counter = 0;

  await page.route(`**/api/v1${WS}/members`, (route) =>
    json(route, [
      { user_id: user.id, email: user.email, full_name: user.full_name, avatar_url: null, role: "owner", joined_at: ISO_NOW },
      { user_id: TEAMMATE.id, email: "ana@example.com", full_name: TEAMMATE.full_name, avatar_url: null, role: "member", joined_at: ISO_NOW },
    ]),
  );
  await page.route(`**/api/v1${WS}/assistant/conversations`, (route) =>
    json(route, [
      { id: "conv-1", title: "Planning the pricing launch", status: "active", created_at: ISO_NOW, updated_at: ISO_NOW },
    ]),
  );

  const handler = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(`/api/v1${WS}`, "");
    const method = request.method();
    const body = (method === "GET" ? null : (request.postDataJSON?.() ?? null)) as Record<string, unknown> | null;
    if (method !== "GET") {
      state.calls.push({ method, path, body });
      if (request.headers()["x-csrf-token"] !== "csrf-token") return json(route, { code: "csrf_failed" }, 403);
    }

    // ---- notifications
    if (path === "/notifications/count") return json(route, { unread: state.notifications.filter((n) => !n.read).length });
    if (path === "/notifications" && method === "GET") {
      const unread = url.searchParams.get("unread") === "true";
      const limit = Number(url.searchParams.get("limit") ?? 20);
      const cursor = Number(url.searchParams.get("cursor") ?? 0);
      const all = state.notifications.filter((n) => !unread || !n.read);
      const items = all.slice(cursor, cursor + limit);
      return json(route, { items, next_cursor: cursor + limit < all.length ? String(cursor + limit) : null });
    }
    if (path === "/notifications/read-all") {
      state.notifications.forEach((n) => (n.read = true));
      return empty(route);
    }
    if (path === "/notifications/preferences") {
      if (method === "PATCH") {
        for (const [kind, value] of Object.entries(body ?? {})) {
          state.preferences[kind as keyof NotificationPreferences] = {
            ...state.preferences[kind as keyof NotificationPreferences]!,
            ...(value as object),
          };
        }
      }
      return json(route, state.preferences);
    }
    let m = /^\/notifications\/([^/]+)\/read$/.exec(path);
    if (m) {
      const n = state.notifications.find((x) => x.id === m![1]);
      if (n) n.read = true;
      return empty(route);
    }
    m = /^\/notifications\/([^/]+)$/.exec(path);
    if (m && method === "DELETE") {
      state.notifications = state.notifications.filter((x) => x.id !== m![1]);
      return empty(route);
    }

    // ---- tasks
    if (path === "/tasks" && method === "GET") {
      const status = url.searchParams.get("status");
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const assignee = url.searchParams.get("assignee");
      const due = url.searchParams.get("due");
      return json(
        route,
        state.tasks
          .filter(
            (t) =>
              (!status || t.status === status) &&
              (!q || t.title.toLowerCase().includes(q)) &&
              (assignee !== "me" || t.assignee?.id === user.id) &&
              (due !== "overdue" || t.overdue),
          )
          .sort((a, b) => a.status.localeCompare(b.status) || a.position - b.position),
      );
    }
    if (path === "/tasks" && method === "POST") {
      if (body?.assignee_id && body.assignee_id !== user.id && body.assignee_id !== TEAMMATE.id) {
        return json(route, { code: "invalid_assignee", detail: "The assignee must be a member of this workspace." }, 422);
      }
      const created = task({
        id: `t-new-${++counter}`,
        title: String(body?.title ?? ""),
        description: String(body?.description ?? ""),
        status: (body?.status as Task["status"]) ?? "todo",
        priority: (body?.priority as Task["priority"]) ?? "medium",
        due_at: (body?.due_at as string | null) ?? null,
        remind_at: (body?.remind_at as string | null) ?? null,
        visibility: (body?.visibility as Task["visibility"]) ?? "private",
        assignee:
          body?.assignee_id === TEAMMATE.id
            ? TEAMMATE
            : body?.assignee_id === user.id
              ? { id: user.id, full_name: user.full_name }
              : null,
        position: 4096 + counter,
        source: { type: "manual", url: null, label: null, ...((body?.source as object) ?? {}) } as Task["source"],
      });
      state.tasks.push(created);
      return json(route, created, 201);
    }
    if (path === "/tasks/reorder") {
      for (const move of (body?.moves as { id: string; status: Task["status"]; position: number }[]) ?? []) {
        const t = state.tasks.find((x) => x.id === move.id);
        if (t) Object.assign(t, { status: move.status, position: move.position });
      }
      return json(route, state.tasks);
    }
    if (path === "/tasks/suggest") {
      if (state.assistantMissing) return json(route, { code: "assistant_not_configured", detail: "No AI provider" }, 503);
      return json(route, {
        suggestions: [
          { title: "Draft the launch email", description: "Announce the new pricing.", priority: "high", due_at: null },
          { title: "Update the FAQ", description: "", priority: "low", due_at: null },
        ],
      });
    }
    m = /^\/tasks\/([^/]+)$/.exec(path);
    if (m) {
      const t = state.tasks.find((x) => x.id === m![1]);
      if (!t) return json(route, { code: "not_found" }, 404);
      if (method === "DELETE") {
        state.tasks = state.tasks.filter((x) => x.id !== t.id);
        return empty(route);
      }
      const { assignee_id, ...rest } = body ?? {};
      Object.assign(t, rest);
      if (assignee_id !== undefined) t.assignee = assignee_id === TEAMMATE.id ? TEAMMATE : assignee_id ? { id: user.id, full_name: user.full_name } : null;
      return json(route, t);
    }

    // ---- calendar
    if (path === "/calendar/events" && method === "GET") {
      state.eventQueries.push(url.searchParams);
      const sources = [{ source: "google", status: state.googleStatus, ...(state.googleStatus === "error" ? { error: "Token expired" } : {}) }];
      const events = state.googleStatus === "ok" ? state.events : state.events.filter((e) => e.source !== "google");
      return json(route, { events, sources });
    }
    if (path === "/calendar/events" && method === "POST") {
      if (body?.target === "google") {
        state.googleExecution = {
          id: "exec-gcal",
          server_id: null,
          connection_id: "conn-gcal",
          server_name: "Google Calendar",
          tool_id: null,
          tool_name: "create_event",
          qualified_name: "google_calendar__create_event",
          status: "pending_approval",
          source: "manual",
          arguments: body,
          result: null,
          error: null,
          requested_by: { id: user.id, full_name: user.full_name },
          approved_by: null,
          duration_ms: null,
          created_at: ISO_NOW,
          started_at: null,
          finished_at: null,
        };
        return json(route, { execution: state.googleExecution }, 202);
      }
      const created: CalendarEvent = {
        id: `e-new-${++counter}`,
        source: "omnidesk",
        title: String(body?.title ?? ""),
        description: String(body?.description ?? ""),
        location: String(body?.location ?? ""),
        start: String(body?.start),
        end: String(body?.end),
        all_day: Boolean(body?.all_day),
        visibility: (body?.visibility as CalendarEvent["visibility"]) ?? "private",
        url: null,
        editable: true,
        conflicts_with: [],
      };
      state.events.push(created);
      return json(route, { event: created }, 201);
    }
    if (path === "/calendar/availability") {
      const tuesday = plusDays(monday, 8);
      return json(route, {
        timezone: "UTC",
        slots: [
          { start: `${tuesday}T09:00:00Z`, end: `${tuesday}T09:30:00Z` },
          { start: `${tuesday}T14:00:00Z`, end: `${tuesday}T14:30:00Z` },
        ],
      });
    }
    m = /^\/calendar\/events\/([^/]+)$/.exec(path);
    if (m) {
      const e = state.events.find((x) => x.id === m![1]);
      if (!e) return json(route, { code: "not_found" }, 404);
      if (method === "DELETE") {
        state.events = state.events.filter((x) => x.id !== e.id);
        return empty(route);
      }
      Object.assign(e, body);
      return json(route, { event: e });
    }

    // ---- memories
    if (path === "/memories" && method === "GET") return json(route, { enabled: state.memoryEnabled, items: state.memories });
    if (path === "/memories" && method === "POST") {
      const content = String(body?.content ?? "");
      if (SENSITIVE.test(content)) {
        return json(route, { code: "sensitive_content", detail: "Content looks like a secret." }, 422);
      }
      const created = memory({
        id: `m-new-${++counter}`,
        content,
        kind: (body?.kind as Memory["kind"]) ?? "note",
        source: (body?.source as Memory["source"]) ?? "manual",
      });
      state.memories.unshift(created);
      return json(route, created, 201);
    }
    if (path === "/memories" && method === "DELETE") {
      state.memories = [];
      return empty(route);
    }
    if (path === "/memories/settings") {
      state.memoryEnabled = Boolean(body?.enabled);
      return json(route, { enabled: state.memoryEnabled });
    }
    if (path === "/memories/export") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "content-disposition": 'attachment; filename="omnidesk-memories.json"' },
        body: JSON.stringify(state.memories),
      });
    }
    if (path === "/memories/suggest") {
      return json(route, {
        suggestions: [
          { kind: "project", content: "Owns the pricing launch on 15 January." },
          { kind: "preference", content: "Likes weekly summaries on Fridays." },
        ],
      });
    }
    m = /^\/memories\/([^/]+)$/.exec(path);
    if (m) {
      const mem = state.memories.find((x) => x.id === m![1]);
      if (!mem) return json(route, { code: "not_found" }, 404);
      if (method === "DELETE") {
        state.memories = state.memories.filter((x) => x.id !== mem.id);
        return empty(route);
      }
      if (typeof body?.content === "string" && SENSITIVE.test(body.content)) {
        return json(route, { code: "sensitive_content", detail: "Content looks like a secret." }, 422);
      }
      Object.assign(mem, body);
      return json(route, mem);
    }

    // ---- Google Calendar approval
    if (path === "/mcp/executions/exec-gcal/approve" && state.googleExecution) {
      state.googleExecution = { ...state.googleExecution, status: "succeeded", finished_at: ISO_NOW };
      return json(route, state.googleExecution);
    }
    if (path === "/mcp/executions/exec-gcal/reject" && state.googleExecution) {
      state.googleExecution = { ...state.googleExecution, status: "rejected", finished_at: ISO_NOW };
      return json(route, state.googleExecution);
    }

    return route.fallback();
  };

  const prefixes = ["notifications", "tasks", "calendar", "memories", "mcp/executions/exec-gcal"].map(
    (p) => `/api/v1${WS}/${p}`,
  );
  await page.route(
    (url) => prefixes.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`)),
    handler,
  );
  return state;
}
