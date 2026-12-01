import type { Page, Route } from "@playwright/test";
import { WS_ID } from "./fixtures";

/*
 * Stateful mock of the Workflow Automation API (docs/WORKFLOWS.md). Test double only.
 * Register AFTER mockApi(): Playwright matches the most recently registered route first.
 */

const NOW = "2026-12-01T09:00:00Z";
const BASE = `**/api/v1/workspaces/${WS_ID}`;

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

export const templateGraph = {
  nodes: [
    { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, label: "", config: { kind: "manual" } },
    {
      id: "prs",
      type: "tool",
      position: { x: 0, y: 150 },
      label: "Open pull requests",
      config: { tool_key: "app:github/list_pull_requests", arguments: { repo: "acme/web" }, require_approval: false },
    },
    {
      id: "summary",
      type: "ai",
      position: { x: 0, y: 300 },
      label: "Summarise",
      config: { prompt: "Summarise {{steps.prs.data}}", system: "", output: "text" },
    },
  ],
  edges: [
    { id: "e1", source: "trigger", target: "prs", source_handle: null },
    { id: "e2", source: "prs", target: "summary", source_handle: null },
  ],
};

export const templates = [
  {
    key: "dev_report",
    name: "Weekly dev report",
    description: "Summarises open pull requests with AI.",
    apps: ["GitHub"],
    graph: templateGraph,
  },
];

export const toolOptions = [
  {
    key: "app:github/list_pull_requests",
    title: "List pull requests",
    app: "GitHub",
    description: "Pull requests in a repository.",
    read_only: true,
    needs_approval: false,
    input_schema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "owner/name" },
        state: { type: "string", enum: ["open", "closed", "all"] },
      },
      required: ["repo"],
    },
  },
  {
    key: "app:gmail/send_email",
    title: "Send email",
    app: "Gmail",
    description: "Send an email.",
    read_only: false,
    needs_approval: true,
    input_schema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to", "subject", "body"] },
  },
];

type Graph = typeof templateGraph | { nodes: unknown[]; edges: unknown[] };

export interface WorkflowMock {
  calls: { method: string; path: string; body: unknown }[];
  state: { graph: Graph; version: number; enabled: boolean; name: string; created: boolean };
}

/** Installs the workflow routes. Runs progress on each poll: running → waiting (approval) → after approve, succeeded. */
export async function mockWorkflowsApi(page: Page): Promise<WorkflowMock> {
  const mock: WorkflowMock = {
    calls: [],
    state: { graph: templateGraph, version: 1, enabled: false, name: "", created: false },
  };
  const runs = new Map<string, { polls: number; approved: boolean; cancelled: boolean; created_at: string }>();

  const detail = () => ({
    id: "wf-1",
    name: mock.state.name,
    description: "Summarises open pull requests with AI.",
    enabled: mock.state.enabled,
    trigger_kind: "manual",
    trigger_summary: "When run manually",
    next_run_at: null,
    version: mock.state.version,
    valid: true,
    last_run: null,
    last_error: null,
    run_count: runs.size,
    created_at: NOW,
    updated_at: NOW,
    graph: mock.state.graph,
    issues: [],
    webhook_url: null,
  });

  const runSummary = (id: string) => {
    const r = runs.get(id)!;
    const status = r.cancelled ? "cancelled" : r.approved ? "succeeded" : r.polls <= 1 ? "running" : "waiting";
    return {
      id,
      workflow_id: "wf-1",
      workflow_name: mock.state.name,
      version: mock.state.version,
      status,
      trigger: "manual",
      input: {},
      output: status === "succeeded" ? { value: "3 open pull requests" } : null,
      error: null,
      created_at: r.created_at,
      started_at: r.created_at,
      finished_at: status === "succeeded" || status === "cancelled" ? NOW : null,
    };
  };

  const runDetail = (id: string) => {
    const run = runSummary(id);
    const r = runs.get(id)!;
    const steps: unknown[] = [
      {
        id: `${id}-s1`, node_id: "trigger", node_type: "trigger", status: "succeeded", attempt: 1,
        input: null, output: {}, error: null, waiting_for: null, resume_at: null, execution: null,
        started_at: NOW, finished_at: NOW,
      },
      {
        id: `${id}-s2`, node_id: "prs", node_type: "tool",
        status: r.polls <= 1 && !r.cancelled ? "running" : "succeeded", attempt: 1,
        input: { repo: "acme/web" },
        output: r.polls <= 1 ? null : { data: { pull_requests: [{ title: "<img src=x onerror=alert(1)> Fix login" }] }, text: "" },
        error: null, waiting_for: null, resume_at: null, execution: null, started_at: NOW, finished_at: r.polls <= 1 ? null : NOW,
      },
    ];
    if (r.polls > 1) {
      steps.push({
        id: `${id}-s3`, node_id: "approval_1", node_type: "approval",
        status: r.cancelled ? "cancelled" : r.approved ? "succeeded" : "waiting", attempt: 1,
        input: { message: "Send the report?" }, output: r.approved ? { approved_by: { id: "u1", full_name: "Test User" } } : null,
        error: null, waiting_for: r.approved || r.cancelled ? null : "approval", resume_at: null, execution: null,
        started_at: NOW, finished_at: r.approved ? NOW : null,
      });
    }
    return { ...run, graph: mock.state.graph, steps };
  };

  const record = (route: Route) => {
    const request = route.request();
    if (request.method() !== "GET") {
      mock.calls.push({ method: request.method(), path: new URL(request.url()).pathname, body: request.postDataJSON?.() ?? null });
    }
  };

  await page.route(`${BASE}/workflows`, (route) => {
    record(route);
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { name: string; template_key?: string };
      mock.state.name = body.name;
      mock.state.created = true;
      return json(route, detail(), 201);
    }
    return json(route, mock.state.created ? [detail()] : []);
  });
  await page.route(`${BASE}/workflows/templates`, (route) => json(route, templates));
  await page.route(`${BASE}/workflows/tool-options`, (route) => json(route, toolOptions));
  await page.route(`${BASE}/workflows/wf-1`, (route) => {
    record(route);
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as { graph?: Graph; enabled?: boolean; name?: string };
      if (body.graph) {
        mock.state.graph = body.graph;
        mock.state.version += 1;
      }
      if (body.name) mock.state.name = body.name;
      if (body.enabled !== undefined) mock.state.enabled = body.enabled;
    }
    return json(route, detail());
  });
  await page.route(`${BASE}/workflows/wf-1/versions`, (route) =>
    json(route, Array.from({ length: mock.state.version }, (_, i) => ({
      version: mock.state.version - i, created_at: NOW, created_by: { id: "u1", full_name: "Test User" }, node_count: 3,
    }))),
  );
  await page.route(`${BASE}/workflows/wf-1/runs**`, (route) => {
    record(route);
    if (route.request().method() === "POST") {
      const id = `run-${runs.size + 1}`;
      runs.set(id, { polls: 0, approved: false, cancelled: false, created_at: NOW });
      return json(route, runSummary(id), 201);
    }
    return json(route, { items: [...runs.keys()].reverse().map(runSummary), next_cursor: null });
  });
  await page.route(`${BASE}/workflow-runs/**`, (route) => {
    record(route);
    const path = new URL(route.request().url()).pathname;
    const match = path.match(/workflow-runs\/([^/]+)(?:\/(.*))?$/);
    const id = match?.[1] ?? "";
    const rest = match?.[2] ?? "";
    const run = runs.get(id);
    if (!run) return json(route, { code: "not_found", detail: "No such run" }, 404);
    if (rest === "cancel") {
      run.cancelled = true;
      return json(route, runSummary(id));
    }
    if (rest.endsWith("/approve")) {
      run.approved = true;
      return json(route, runDetail(id));
    }
    run.polls += 1;
    return json(route, runDetail(id));
  });
  return mock;
}
