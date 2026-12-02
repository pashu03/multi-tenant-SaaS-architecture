import type { Page, Route } from "@playwright/test";
import type {
  AdminUser,
  AdminWorkspaceDetail,
  Analytics,
  Billing,
  Invoice,
  Plan,
  SsoSettings,
  SupportGrant,
} from "../lib/api/types";
import { user, WS_ID } from "./fixtures";

/*
 * Stateful mock of the Phase 7 API: billing, analytics, support access, SSO and the Super Admin panel
 * (docs/BILLING.md, docs/ADMIN.md). Test double only. Register AFTER mockApi(): Playwright matches the most
 * recently registered route first, and anything not handled here falls back to mockApi.
 */

const NOW = new Date();
const ISO_NOW = NOW.toISOString();
const IN_30_DAYS = new Date(NOW.getTime() + 30 * 86_400_000).toISOString();
const WS = `/workspaces/${WS_ID}`;
export const CHECKOUT_URL = "https://checkout.stripe.test/c/cs_test_1";
export const PORTAL_URL = "https://billing.stripe.test/p/cus_1";
export const OTHER_WS = "0190e0e0-0000-7000-8000-0000000000w2";
export const OTHER_USER = "0190e0e0-0000-7000-8000-0000000000u9";

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

function problem(route: Route, status: number, code: string, detail = code) {
  return route.fulfill({
    status,
    contentType: "application/problem+json",
    body: JSON.stringify({ type: "about:blank", title: "Error", status, detail, code }),
  });
}

const LIMITS = {
  free: { workspaces: 2, members_per_workspace: 3, mcp_servers: 2, connected_apps: 3, ai_credits_monthly: 100 },
  professional: { workspaces: 5, members_per_workspace: 5, mcp_servers: 25, connected_apps: 25, ai_credits_monthly: 5000 },
  business: { workspaces: 25, members_per_workspace: 50, mcp_servers: 100, connected_apps: 100, ai_credits_monthly: 25000 },
  enterprise: { workspaces: null, members_per_workspace: null, mcp_servers: null, connected_apps: null, ai_credits_monthly: null },
};

export const PLANS: Plan[] = [
  { key: "free", name: "Free", description: "For individuals.", price_monthly_cents: 0, currency: "usd", is_public: true, sort_order: 0, limits: LIMITS.free, features: ["personal_workspace"] },
  { key: "professional", name: "Professional", description: "For professionals.", price_monthly_cents: 1900, currency: "usd", is_public: true, sort_order: 1, limits: LIMITS.professional, features: ["personal_workspace", "workflow_automation"] },
  { key: "business", name: "Business", description: "For teams.", price_monthly_cents: 4900, currency: "usd", is_public: true, sort_order: 2, limits: LIMITS.business, features: ["team_workspaces"] },
  { key: "enterprise", name: "Enterprise", description: "Custom deployment.", price_monthly_cents: null, currency: "usd", is_public: true, sort_order: 3, limits: LIMITS.enterprise, features: ["sso"] },
];

function planByKey(key: string): Plan {
  return PLANS.find((p) => p.key === key) ?? PLANS[0];
}

function daysBack(n: number): string[] {
  return Array.from({ length: n }, (_, i) => new Date(NOW.getTime() - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

export function analyticsData(days: number, empty = false): Analytics {
  const dates = daysBack(days);
  const daily = dates.map((date, i) => ({
    date,
    ai_requests: empty ? 0 : (i * 3) % 7,
    tool_executions: empty ? 0 : (i * 5) % 9,
    tool_failures: empty ? 0 : i % 4 === 0 ? 1 : 0,
    workflow_runs: empty ? 0 : i % 3,
    workflow_failures: empty ? 0 : i % 6 === 0 ? 1 : 0,
    searches: empty ? 0 : i % 2,
  }));
  const sum = (k: keyof (typeof daily)[number]) => daily.reduce((s, d) => s + (d[k] as number), 0);
  return {
    days,
    timezone: "UTC",
    totals: {
      ai_requests: sum("ai_requests"),
      tool_executions: sum("tool_executions"),
      tool_failures: sum("tool_failures"),
      workflow_runs: sum("workflow_runs"),
      workflow_failures: sum("workflow_failures"),
      searches: sum("searches"),
      tasks_completed: empty ? 0 : 4,
    },
    daily,
    top_tools: empty
      ? []
      : [
          { server: "GitHub", tool: "search_issues", executions: 42, failures: 1, avg_duration_ms: 840 },
          { server: "Test Tools", tool: "a_tool_with_an_extremely_long_name_that_must_not_overflow_the_page", executions: 7, failures: 3, avg_duration_ms: null },
        ],
    executions_by_source: empty ? {} : { assistant: 30, manual: 12, workflow: 7 },
    top_workflows: empty ? [] : [{ id: "wf-1", name: "Daily digest", runs: 30, failures: 2, avg_duration_seconds: 4.2 }],
    members: empty ? [] : [{ user_id: user.id, name: user.full_name, ai_requests: 40, tool_executions: 12 }],
  };
}

function grant(over: Partial<SupportGrant> & Pick<SupportGrant, "id" | "status">): SupportGrant {
  return {
    workspace_id: WS_ID,
    workspace_name: "Test Workspace",
    admin: { id: "admin-1", email: "support@omnidesk.example", full_name: "Sam Support" },
    reason: "Customer reported failing tool calls (ticket 1234)",
    hours: 4,
    requested_at: ISO_NOW,
    decided_by: null,
    decided_at: null,
    expires_at: null,
    active: false,
    ...over,
  };
}

export interface CommercialState {
  billing: Billing;
  invoices: Invoice[];
  analyticsEmpty: boolean;
  analyticsQueries: string[];
  grants: SupportGrant[];
  sso: SsoSettings;
  /** Number of verify attempts that fail with domain_not_verified before succeeding. */
  verifyFailures: number;
  adminUsers: AdminUser[];
  adminDetail: AdminWorkspaceDetail;
  diagnosticsActive: boolean;
  calls: { method: string; path: string; body: unknown }[];
}

export interface CommercialOptions {
  stripeEnabled?: boolean;
  plan?: string;
  managedBy?: "stripe" | "internal";
  canManage?: boolean;
  analyticsEmpty?: boolean;
  platformAdmin?: boolean;
  ssoAvailable?: boolean;
}

export async function mockCommercialApi(page: Page, options: CommercialOptions = {}) {
  const plan = options.plan ?? "free";
  const managedBy = options.managedBy ?? "internal";
  const adminId = user.id;
  const state: CommercialState = {
    billing: {
      plan: planByKey(plan),
      subscription: {
        status: "active",
        managed_by: managedBy,
        current_period_end: managedBy === "stripe" ? IN_30_DAYS : null,
        cancel_at_period_end: false,
        has_billing_account: managedBy === "stripe",
      },
      stripe_enabled: options.stripeEnabled ?? true,
      can_manage: options.canManage ?? true,
      usage: [
        { key: "ai_credits_monthly", label: "AI requests", used: 85, limit: 100, period: "month" },
        { key: "tool_executions_daily", label: "Tool executions", used: 12, limit: 200, period: "day" },
        { key: "mcp_servers", label: "MCP servers", used: 3, limit: 2, period: "total" },
        { key: "knowledge_documents", label: "Knowledge documents", used: 4, limit: null, period: "total" },
      ],
    },
    invoices: [
      {
        id: "in_1",
        number: "OD-0001",
        status: "paid",
        amount_due: 1900,
        amount_paid: 1900,
        currency: "usd",
        created: ISO_NOW,
        hosted_invoice_url: "https://invoice.stripe.test/in_1",
        invoice_pdf: null,
      },
    ],
    analyticsEmpty: options.analyticsEmpty ?? false,
    analyticsQueries: [],
    grants: [grant({ id: "g1", status: "requested" }), grant({ id: "g0", status: "denied", reason: "Earlier request" })],
    sso: {
      available: options.ssoAvailable ?? true,
      unavailable_reason: options.ssoAvailable === false ? "Single sign-on is not included in the Free plan." : null,
      callback_url: "http://localhost:3000/api/v1/auth/sso/callback",
      domains: [],
      connection: null,
    },
    verifyFailures: 1,
    adminUsers: [
      { id: adminId, email: user.email, full_name: user.full_name, is_active: true, is_platform_admin: true, email_verified: true, workspaces: 1, last_login_at: ISO_NOW, created_at: ISO_NOW },
      { id: OTHER_USER, email: "ana@corp.example", full_name: "Ana Customer", is_active: true, is_platform_admin: false, email_verified: true, workspaces: 2, last_login_at: null, created_at: ISO_NOW },
    ],
    adminDetail: {
      id: OTHER_WS,
      name: "Corp Team",
      type: "team",
      plan_key: "business",
      subscription_status: "active",
      managed_by: "internal",
      members: 7,
      owner: { id: OTHER_USER, email: "ana@corp.example", full_name: "Ana Customer" },
      created_at: ISO_NOW,
      counts: { mcp_servers: 3, connected_apps: 2, workflows: 5, knowledge_documents: 11, tool_executions_30d: 120, workflow_runs_30d: 40 },
      support_grants: [],
    },
    diagnosticsActive: false,
    calls: [],
  };

  const handler = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1", "");
    const method = request.method();
    if (method !== "GET") state.calls.push({ method, path, body: request.postDataJSON?.() ?? null });

    // ---- platform & identity
    if (path === "/plans") return json(route, PLANS);
    if (path === "/me") return json(route, { ...user, is_platform_admin: options.platformAdmin ?? false });

    // ---- billing
    if (path === `${WS}/billing`) return json(route, state.billing);
    if (path === `${WS}/billing/invoices`) return json(route, state.invoices);
    if (path === `${WS}/billing/checkout`) {
      if (!state.billing.stripe_enabled) return problem(route, 503, "billing_disabled");
      const key = (request.postDataJSON() as { plan_key: string }).plan_key;
      if (state.billing.subscription.managed_by === "stripe") {
        state.billing = { ...state.billing, plan: planByKey(key) };
        return json(route, { status: "updated", url: null, plan_key: key });
      }
      return json(route, { status: "checkout", url: CHECKOUT_URL, plan_key: state.billing.plan.key });
    }
    if (path === `${WS}/billing/portal`) return json(route, { url: PORTAL_URL });
    if (path === `${WS}/billing/cancel` || path === `${WS}/billing/resume`) {
      state.billing = {
        ...state.billing,
        subscription: { ...state.billing.subscription, cancel_at_period_end: path.endsWith("/cancel") },
      };
      return json(route, state.billing);
    }

    // ---- analytics
    if (path === `${WS}/analytics`) {
      const days = Number(url.searchParams.get("days") ?? 30);
      state.analyticsQueries.push(String(days));
      return json(route, analyticsData(days, state.analyticsEmpty));
    }

    // ---- support access (workspace side)
    if (path === `${WS}/support-access`) return json(route, state.grants);
    const decision = path.match(new RegExp(`^${WS}/support-access/([^/]+)/(approve|deny|revoke)$`));
    if (decision) {
      const [, id, action] = decision;
      state.grants = state.grants.map((g) =>
        g.id !== id
          ? g
          : action === "approve"
            ? { ...g, status: "approved", active: true, decided_by: { id: user.id, full_name: user.full_name, email: user.email }, decided_at: ISO_NOW, expires_at: new Date(NOW.getTime() + g.hours * 3_600_000).toISOString() }
            : { ...g, status: action === "deny" ? "denied" : "revoked", active: false, decided_at: ISO_NOW },
      );
      return json(route, state.grants.find((g) => g.id === id));
    }

    // ---- SSO
    if (path === `${WS}/sso` && method === "GET") return json(route, state.sso);
    if (path === `${WS}/sso/domains` && method === "POST") {
      const domain = String((request.postDataJSON() as { domain: string }).domain).replace(/^@/, "").toLowerCase();
      const row = {
        id: `d-${domain}`,
        domain,
        verified: false,
        verified_at: null,
        last_checked_at: null,
        txt_name: `_omnidesk-challenge.${domain}`,
        txt_value: "omnidesk-domain-verification=tok123",
      };
      state.sso = { ...state.sso, domains: [...state.sso.domains, row] };
      return json(route, row, 201);
    }
    const verify = path.match(new RegExp(`^${WS}/sso/domains/([^/]+)/verify$`));
    if (verify) {
      if (state.verifyFailures > 0) {
        state.verifyFailures -= 1;
        state.sso = {
          ...state.sso,
          domains: state.sso.domains.map((d) => (d.id === verify[1] ? { ...d, last_checked_at: ISO_NOW } : d)),
        };
        return problem(route, 422, "domain_not_verified", "No TXT record _omnidesk-challenge.acme.example with the expected value was found yet.");
      }
      state.sso = {
        ...state.sso,
        domains: state.sso.domains.map((d) => (d.id === verify[1] ? { ...d, verified: true, verified_at: ISO_NOW } : d)),
      };
      return json(route, state.sso.domains.find((d) => d.id === verify[1]));
    }
    if (path === `${WS}/sso` && method === "PUT") {
      const body = request.postDataJSON() as { issuer: string; client_id: string; client_secret?: string; default_role: "member" | "viewer"; enabled: boolean; enforce: boolean };
      state.sso = {
        ...state.sso,
        connection: {
          issuer: body.issuer,
          client_id: body.client_id,
          has_client_secret: Boolean(body.client_secret) || Boolean(state.sso.connection?.has_client_secret),
          default_role: body.default_role,
          enabled: body.enabled,
          enforce: body.enforce,
          last_login_at: null,
          last_error: null,
          updated_at: new Date().toISOString(),
        },
      };
      return json(route, state.sso);
    }

    // ---- super admin
    if (path.startsWith("/admin/") && !options.platformAdmin) return problem(route, 403, "forbidden");
    if (path === "/admin/overview") {
      return json(route, {
        users: { total: 42, active_30d: 30, new_7d: 5, admins: 1, suspended: 1, unverified: 3 },
        workspaces: { total: 50, personal: 40, team: 10 },
        plans: [
          { key: "free", name: "Free", workspaces: 44, paying: 0 },
          { key: "professional", name: "Professional", workspaces: 4, paying: 3 },
          { key: "business", name: "Business", workspaces: 2, paying: 1 },
          { key: "enterprise", name: "Enterprise", workspaces: 0, paying: 0 },
        ],
        mrr_cents: 3 * 1900 + 4900,
        signups_30d: daysBack(30).map((date, i) => ({ date, count: i % 3 })),
        usage_month: { ai_requests: 1200, tool_executions: 800, workflow_runs: 300, knowledge_documents: 90, knowledge_storage_mb: 12.5 },
        health_24h: { tool_executions: 100, tool_failures: 12, tool_p95_ms: 1500, workflow_runs: 20, workflow_failures: 1, workflow_active: 2, workflow_backlog: 0, mcp_servers: 30, mcp_servers_unhealthy: 2, knowledge_failed: 1, knowledge_processing: 0 },
        system: { environment: "development", email_mode: "mock", stripe_enabled: false, ai_enabled: true, ai_model: "gemini-3.5-flash-lite", background_runner: true, rate_limiter: "memory" },
      });
    }
    if (path === "/admin/workspaces") {
      const { counts: _c, support_grants: _g, ...row } = state.adminDetail;
      void _c;
      void _g;
      const q = url.searchParams.get("q") ?? "";
      const items = [row].filter((w) => !q || w.name.toLowerCase().includes(q.toLowerCase()) || w.owner?.email?.includes(q));
      return json(route, { items, next_cursor: null });
    }
    if (path === `/admin/workspaces/${OTHER_WS}`) return json(route, state.adminDetail);
    if (path === `/admin/workspaces/${OTHER_WS}/support-access`) {
      const body = request.postDataJSON() as { reason: string; hours: number };
      const g = grant({ id: "g-new", status: "requested", workspace_id: OTHER_WS, workspace_name: "Corp Team", admin: { id: adminId, email: user.email, full_name: user.full_name }, reason: body.reason, hours: body.hours });
      state.adminDetail = { ...state.adminDetail, support_grants: [g, ...state.adminDetail.support_grants] };
      return json(route, g, 201);
    }
    if (path === `/admin/workspaces/${OTHER_WS}/plan`) {
      const body = request.postDataJSON() as { plan_key: string };
      state.adminDetail = { ...state.adminDetail, plan_key: body.plan_key };
      return json(route, state.adminDetail);
    }
    if (path === `/admin/workspaces/${OTHER_WS}/diagnostics`) {
      if (!state.diagnosticsActive) return problem(route, 403, "support_access_required");
      return json(route, {
        workspace_id: OTHER_WS,
        expires_at: IN_30_DAYS,
        mcp_servers: [{ name: "Tools", status: "unhealthy", enabled: true, transport: "streamable_http", last_checked_at: ISO_NOW, last_error: "connection_failed: refused", consecutive_failures: 4 }],
        failed_executions: [{ created_at: ISO_NOW, server: "Tools", tool: "fails", source: "manual", error_code: "tool_error", error_message: "boom", duration_ms: 12 }],
        failed_workflow_runs: [],
        failed_documents: [],
        integrations: [{ connector: "gmail", status: "expired", last_error: "invalid_grant", last_used_at: null }],
      });
    }
    if (path === "/admin/users") return json(route, { items: state.adminUsers, next_cursor: null });
    const suspend = path.match(/^\/admin\/users\/([^/]+)\/(suspend|reactivate)$/);
    if (suspend) {
      state.adminUsers = state.adminUsers.map((u) => (u.id === suspend[1] ? { ...u, is_active: suspend[2] === "reactivate" } : u));
      return json(route, state.adminUsers.find((u) => u.id === suspend[1]));
    }
    if (path === "/admin/audit") {
      return json(route, {
        items: [
          { id: "a1", action: "admin.user_suspended", actor: { id: adminId, email: user.email, full_name: user.full_name }, actor_type: "user", target_type: "user", target_id: OTHER_USER, metadata: { reason: "Abuse report #7", email: "ana@corp.example" }, ip_address: null, created_at: ISO_NOW },
        ],
        next_cursor: null,
      });
    }
    if (path === "/admin/support-access") {
      return json(route, [grant({ id: "g-mine", status: "approved", active: true, workspace_name: "Corp Team", expires_at: IN_30_DAYS })]);
    }
    return route.fallback();
  };

  await page.route(
    (u) =>
      u.pathname === "/api/v1/plans" ||
      u.pathname === "/api/v1/me" ||
      u.pathname.startsWith("/api/v1/admin/") ||
      ["billing", "analytics", "support-access", "sso"].some(
        (p) => u.pathname === `/api/v1${WS}/${p}` || u.pathname.startsWith(`/api/v1${WS}/${p}/`),
      ),
    handler,
  );
  return state;
}

/** Stub a Stripe/IdP-hosted page so window.location.assign() to it can be asserted. */
export async function stubExternalPage(page: Page, pattern: string, title: string) {
  await page.route(pattern, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><title>${title}</title><h1>${title}</h1>` }),
  );
}
