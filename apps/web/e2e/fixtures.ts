import type { Page, Route } from "@playwright/test";

/*
 * Contract fixtures (docs/API.md) used to exercise the client against a
 * mocked API. These are test doubles only — never shipped to users.
 */

export const WS_ID = "0190e0e0-0000-7000-8000-000000000001";
export const SERVER_ID = "0190e0e0-0000-7000-8000-0000000000aa";
const now = new Date().toISOString();

export const user = {
  id: "0190e0e0-0000-7000-8000-0000000000u1",
  email: "test.user@example.com",
  full_name: "Test User",
  avatar_url: null,
  email_verified: true,
  timezone: "UTC",
  locale: "en",
  is_platform_admin: false,
  has_password: true,
  oauth_providers: [],
  created_at: now,
};

export const workspace = {
  id: WS_ID,
  name: "Test Workspace",
  slug: "test-ws",
  type: "team",
  role: "owner",
  plan: { key: "free", name: "Free" },
  member_count: 1,
  created_at: now,
  permissions: [
    "workspace.read",
    "workspace.update",
    "workspace.delete",
    "members.read",
    "members.invite",
    "members.manage",
    "integrations.read",
    "integrations.connect",
    "integrations.manage",
    "agents.create",
    "workflows.create",
    "mcp.read",
    "mcp.manage",
    "mcp.execute",
    "mcp.approve",
    "audit.read",
    "billing.read",
    "billing.manage",
  ],
  limits: { mcp_servers: 1, members_per_workspace: 1, tool_executions_daily: 200 },
  features: ["personal_workspace", "custom_mcp_servers"],
  usage: { mcp_servers: 1, members: 1 },
};

export const server = {
  id: SERVER_ID,
  name: "Test Tools",
  slug: "test_tools",
  description: "Fixture server",
  url: "https://mcp.example.com/mcp",
  transport: "streamable_http",
  auth_type: "bearer",
  has_credential: true,
  credential_hint: "••••9f2c",
  custom_header_names: [],
  timeout_seconds: 30,
  enabled: true,
  enabled_capabilities: { tools: true, resources: true, prompts: true },
  status: "healthy",
  last_checked_at: now,
  last_error: null,
  consecutive_failures: 0,
  protocol_version: "2025-06-18",
  server_info: { name: "test", version: "1.0.0" },
  capabilities: { tools: {} },
  tool_count: 2,
  enabled_tool_count: 1,
  tools_needing_review: 1,
  created_at: now,
  updated_at: now,
};

const baseTool = {
  server_id: SERVER_ID,
  server_name: "Test Tools",
  output_schema: null,
  previous_definition: null,
  is_available: true,
  definition_hash: "sha256:abc",
  first_seen_at: now,
  last_seen_at: now,
  updated_at: now,
};

export const tools = [
  {
    ...baseTool,
    id: "tool-1",
    name: "create_issue",
    qualified_name: "test_tools__create_issue",
    title: "Create issue",
    description: "Creates an issue. <script>alert(1)</script>",
    input_schema: {
      type: "object",
      properties: { title: { type: "string", description: "Issue title" }, priority: { type: "integer" } },
      required: ["title"],
    },
    annotations: { read_only_hint: false, destructive_hint: false, open_world_hint: true },
    enabled: true,
    policy: "require_approval",
    review_state: "approved",
  },
  {
    ...baseTool,
    id: "tool-2",
    name: "search",
    qualified_name: "test_tools__search",
    title: "Search",
    description: "Search things",
    input_schema: { type: "object", properties: { q: { type: "string" } } },
    annotations: { read_only_hint: true },
    enabled: false,
    policy: "allow",
    review_state: "changed",
    previous_definition: { description: "Search", input_schema: { type: "object", properties: {} } },
  },
];

export const pendingExecution = {
  id: "exec-1",
  server_id: SERVER_ID,
  server_name: "Test Tools",
  tool_id: "tool-1",
  tool_name: "create_issue",
  qualified_name: "test_tools__create_issue",
  status: "pending_approval",
  source: "manual",
  arguments: { title: "Bug" },
  result: null,
  error: null,
  requested_by: { id: user.id, full_name: user.full_name },
  approved_by: null,
  duration_ms: null,
  created_at: now,
  started_at: null,
  finished_at: null,
};

export const succeededExecution = {
  ...pendingExecution,
  status: "succeeded",
  approved_by: { id: user.id, full_name: user.full_name },
  duration_ms: 120,
  started_at: now,
  finished_at: now,
  result: {
    is_error: false,
    content: [{ type: "text", text: "<img src=x onerror=alert(1)> created #42" }],
    structured_content: null,
    truncated: false,
  },
};

const meta = {
  name: "OmniDesk AI",
  version: "0.2.0",
  environment: "test",
  features: { email_verification_required: true, oauth_providers: [], registration_open: true },
  modules: [
    { key: "overview", status: "available" },
    { key: "mcp_servers", status: "available" },
    { key: "applications", status: "available" },
    { key: "assistant", status: "available" },
  ],
};

const overview = {
  mcp: { servers: 1, healthy: 1, unhealthy: 0, tools_total: 2, tools_enabled: 1, tools_needing_review: 1 },
  executions: { last_24h: 3, failed_24h: 0, pending_approvals: 1 },
  apps: { connected: 0, mine: 0, mine_expired: 0 },
  recent_executions: [pendingExecution],
  recent_activity: [],
  members: 1,
  plan: { key: "free", name: "Free" },
  usage: { tool_executions_today: 3 },
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

/** Mocks the backend for an authenticated owner and returns a log of mutating calls. */
export async function mockApi(page: Page) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  let approved = false;
  await page.context().addCookies([
    { name: "od_at", value: "test", domain: "localhost", path: "/" },
    { name: "od_csrf", value: "csrf-token", domain: "localhost", path: "/" },
  ]);
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1", "");
    const method = request.method();
    if (method !== "GET") {
      calls.push({ method, path, body: request.postDataJSON?.() ?? null });
      if (request.headers()["x-csrf-token"] !== "csrf-token") return json(route, { code: "csrf_failed" }, 403);
    }
    const ws = `/workspaces/${WS_ID}`;
    if (path === "/meta") return json(route, meta);
    if (path === "/me") return json(route, user);
    if (path === "/workspaces") return json(route, [workspace]);
    if (path === ws) return json(route, workspace);
    if (path === `${ws}/overview`) return json(route, overview);
    if (path === `${ws}/mcp/servers`) return json(route, [server]);
    if (path === `${ws}/mcp/servers/${SERVER_ID}`) return json(route, server);
    if (path === `${ws}/mcp/servers/${SERVER_ID}/tools`) return json(route, tools);
    if (path === `${ws}/mcp/tools/tool-1/execute`) return json(route, pendingExecution, 202);
    if (path === `${ws}/mcp/executions/exec-1/approve`) {
      approved = true;
      return json(route, succeededExecution);
    }
    if (path === `${ws}/mcp/executions/exec-1`) return json(route, approved ? succeededExecution : pendingExecution);
    if (path.startsWith(`${ws}/mcp/executions`)) return json(route, { items: [approved ? succeededExecution : pendingExecution], next_cursor: null });
    if (path === `${ws}/connections`) return json(route, []);
    if (path === `${ws}/workflows`) return json(route, []);
    if (path === "/integrations/catalog") return json(route, []);
    // The top-bar bell polls these on every page.
    if (path === `${ws}/notifications/count`) return json(route, { unread: 0 });
    if (path === `${ws}/notifications`) return json(route, { items: [], next_cursor: null });
    return json(route, { code: "not_found", detail: `No fixture for ${method} ${path}` }, 404);
  });
  return calls;
}
