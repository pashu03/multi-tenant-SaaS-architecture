import { formatNumber, humanize } from "@/lib/format";
import type { PlanLimits } from "@/lib/api/types";

export const LIMIT_LABELS: Record<string, string> = {
  workspaces: "Workspaces",
  members_per_workspace: "Members per workspace",
  mcp_servers: "Custom MCP servers",
  connected_apps: "Connected apps",
  ai_credits_monthly: "AI credits / month",
  workflow_runs_monthly: "Workflow runs / month",
  tool_executions_daily: "Tool executions / day",
};

export const FEATURE_LABELS: Record<string, string> = {
  personal_workspace: "Personal workspace",
  basic_dashboard: "Workspace dashboard",
  custom_mcp_servers: "Custom MCP servers",
  advanced_assistant: "Advanced AI assistant",
  custom_agents: "Custom AI agents",
  workflow_automation: "Workflow automation",
  team_workspaces: "Organizational workspaces",
  team_collaboration: "Team collaboration",
  shared_agents: "Shared agents & workflows",
  advanced_permissions: "Advanced permissions",
  central_admin: "Centralized administration",
  sso: "Enterprise identity (SSO)",
  advanced_audit_logs: "Advanced audit logs",
  custom_integrations: "Custom integrations",
  security_policies: "Configurable security policies",
  dedicated_support: "Dedicated support",
  custom_deployment: "Custom deployment options",
  audit_logs: "Audit logs",
};

export function featureLabel(key: string) {
  return FEATURE_LABELS[key] ?? humanize(key);
}

export function limitLabel(key: string) {
  return LIMIT_LABELS[key] ?? humanize(key);
}

export function formatLimit(value: number | null | undefined) {
  if (value === null) return "Unlimited";
  if (value === undefined) return "—";
  return formatNumber(value);
}

export function orderedLimits(limits: PlanLimits): [string, number | null][] {
  const order = Object.keys(LIMIT_LABELS);
  const entries = Object.entries(limits).filter((entry): entry is [string, number | null] => entry[1] !== undefined);
  return entries.sort(([a], [b]) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}
