"use client";

import { CardGridSkeleton, ErrorState } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import type { AdminOverview } from "@/lib/api/types";
import { useAdminOverview } from "@/lib/admin-queries";
import { formatDuration, formatNumber, formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";

export function AdminOverviewTab() {
  const overview = useAdminOverview();
  if (overview.isPending) return <CardGridSkeleton count={8} />;
  if (overview.isError) return <ErrorState error={overview.error} onRetry={() => overview.refetch()} />;
  return <OverviewContent data={overview.data} />;
}

function OverviewContent({ data }: { data: AdminOverview }) {
  const { users, workspaces, health_24h: health, usage_month: usage, system } = data;
  const toolRate = health.tool_executions ? (health.tool_failures / health.tool_executions) * 100 : 0;
  const runRate = health.workflow_runs ? (health.workflow_failures / health.workflow_runs) * 100 : 0;
  const totalWs = Math.max(1, data.plans.reduce((sum, p) => sum + p.workspaces, 0));

  return (
    <div className="space-y-8">
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Key figures">
        <Tile label="Monthly recurring revenue" value={formatPrice(data.mrr_cents, "usd")} hint="Active Stripe subscriptions" />
        <Tile label="Users" value={formatNumber(users.total)} hint={`${formatNumber(users.active_30d)} active in 30 days`} />
        <Tile label="Workspaces" value={formatNumber(workspaces.total)} hint={`${workspaces.team} team · ${workspaces.personal} personal`} />
        <Tile label="New users (7 days)" value={formatNumber(users.new_7d)} hint={`${users.unverified} unverified · ${users.suspended} suspended`} />
      </ul>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Sign-ups, last 30 days">
          <Sparkline points={data.signups_30d} />
        </Panel>
        <Panel title="Plans">
          <ul className="space-y-2.5" aria-label="Plan distribution">
            {data.plans.map((p) => (
              <li key={p.key} className="space-y-1">
                <div className="flex justify-between gap-2 text-sm">
                  <span>{p.name}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatNumber(p.workspaces)} workspaces{p.paying > 0 && ` · ${formatNumber(p.paying)} paying`}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-muted" aria-hidden>
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(p.workspaces / totalWs) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Health, last 24 hours">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Stat label="Tool executions" value={formatNumber(health.tool_executions)} />
            <Stat
              label="Tool failures"
              value={`${formatNumber(health.tool_failures)} (${toolRate.toFixed(1)}%)`}
              bad={toolRate >= 10}
            />
            <Stat label="Tool p95 latency" value={formatDuration(health.tool_p95_ms)} />
            <Stat label="Workflow runs" value={formatNumber(health.workflow_runs)} />
            <Stat
              label="Workflow failures"
              value={`${formatNumber(health.workflow_failures)} (${runRate.toFixed(1)}%)`}
              bad={runRate >= 10}
            />
            <Stat label="Workflows running / waiting" value={formatNumber(health.workflow_active)} />
            <Stat label="Queued over 5 min" value={formatNumber(health.workflow_backlog)} bad={health.workflow_backlog > 0} />
            <Stat
              label="Unhealthy MCP servers"
              value={`${formatNumber(health.mcp_servers_unhealthy)} of ${formatNumber(health.mcp_servers)}`}
              bad={health.mcp_servers_unhealthy > 0}
            />
            <Stat label="Documents processing" value={formatNumber(health.knowledge_processing)} />
            <Stat label="Documents failed" value={formatNumber(health.knowledge_failed)} bad={health.knowledge_failed > 0} />
          </dl>
        </Panel>
        <div className="space-y-4">
          <Panel title="Usage this month">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <Stat label="AI requests" value={formatNumber(usage.ai_requests)} />
              <Stat label="Tool executions" value={formatNumber(usage.tool_executions)} />
              <Stat label="Workflow runs" value={formatNumber(usage.workflow_runs)} />
              <Stat
                label="Knowledge documents"
                value={`${formatNumber(usage.knowledge_documents)} · ${usage.knowledge_storage_mb} MB`}
              />
            </dl>
          </Panel>
          <Panel title="System configuration">
            <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="System configuration">
              <li><Pill tone="neutral">Environment: {system.environment}</Pill></li>
              <li><Pill tone={system.email_mode === "real" ? "success" : "warning"}>Email: {system.email_mode}</Pill></li>
              <li><Pill tone={system.stripe_enabled ? "success" : "neutral"}>Stripe: {system.stripe_enabled ? "on" : "off"}</Pill></li>
              <li>
                <Pill tone={system.ai_enabled ? "success" : "neutral"}>
                  AI: {system.ai_enabled ? (system.ai_model ?? "on") : "off"}
                </Pill>
              </li>
              <li>
                <Pill tone={system.background_runner ? "success" : "warning"}>
                  Background runner: {system.background_runner ? "on" : "off"}
                </Pill>
              </li>
              <li><Pill tone="neutral">Rate limiter: {system.rate_limiter}</Pill></li>
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <li className="min-w-0 rounded-lg border bg-card p-4">
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</p>}
    </li>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Stat({ label, value, bad = false }: { label: string; value: string; bad?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("font-medium tabular-nums", bad && "text-danger")}>{value}</dd>
    </div>
  );
}

function Sparkline({ points }: { points: { date: string; count: number }[] }) {
  const max = Math.max(1, ...points.map((p) => p.count));
  const total = points.reduce((sum, p) => sum + p.count, 0);
  const n = Math.max(1, points.length - 1);
  const coords = points.map((p, i) => `${(i / n) * 100},${40 - (p.count / max) * 36}`).join(" ");
  return (
    <div>
      <p className="text-2xl font-semibold tabular-nums">{formatNumber(total)}</p>
      <svg
        role="img"
        aria-label={`${total} sign-ups in the last 30 days`}
        viewBox="0 0 100 42"
        preserveAspectRatio="none"
        className="mt-2 block h-16 w-full"
      >
        <polyline points={`0,42 ${coords} 100,42`} className="fill-primary/10" stroke="none" />
        <polyline points={coords} fill="none" className="stroke-primary" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}
