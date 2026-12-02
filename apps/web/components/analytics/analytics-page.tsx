"use client";

import { BarChart3, Lock } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { PageHeader, Section } from "@/components/common/page-header";
import { CardGridSkeleton, EmptyState, ErrorState } from "@/components/common/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Analytics, AnalyticsDays } from "@/lib/api/types";
import { useAnalytics } from "@/lib/commercial-queries";
import { formatDuration, formatNumber, humanize } from "@/lib/format";
import { DailyChart } from "./daily-chart";

const PERIODS: AnalyticsDays[] = [7, 30, 90];

const SOURCE_LABELS: Record<string, string> = {
  manual: "Run by hand",
  assistant: "AI assistant",
  agent: "Agents",
  workflow: "Workflows",
  search: "Universal search",
};

export function AnalyticsPage() {
  const { workspaceId, can } = useWorkspaceContext();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requested = Number(params.get("days"));
  const days: AnalyticsDays = PERIODS.includes(requested as AnalyticsDays) ? (requested as AnalyticsDays) : 30;
  const allowed = can("audit.read");
  const analytics = useAnalytics(workspaceId, days, allowed);

  if (!allowed) {
    return (
      <div className="space-y-6">
        <PageHeader title="Analytics" />
        <EmptyState icon={Lock} title="Owners and admins only" description="Ask a workspace owner or admin for usage figures." />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Analytics"
        description={
          <>
            How this workspace uses AI, tools and workflows. Counts only — no message or document content.
            {analytics.data && <> Days follow your time zone ({analytics.data.timezone}).</>}
          </>
        }
        actions={
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={String(days)}
            onValueChange={(v) => v && router.replace(`${pathname}?days=${v}`, { scroll: false })}
            aria-label="Period"
          >
            {PERIODS.map((p) => (
              <ToggleGroupItem key={p} value={String(p)} aria-label={`Last ${p} days`}>
                {p} days
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        }
      />
      {analytics.isPending ? (
        <CardGridSkeleton count={4} />
      ) : analytics.isError ? (
        <ErrorState error={analytics.error} onRetry={() => analytics.refetch()} />
      ) : (
        <AnalyticsContent data={analytics.data} />
      )}
    </div>
  );
}

function AnalyticsContent({ data }: { data: Analytics }) {
  const { totals } = data;
  const empty = Object.values(totals).every((v) => v === 0);
  if (empty) {
    return (
      <EmptyState
        icon={BarChart3}
        title={`No activity in the last ${data.days} days`}
        description="Figures appear once people use the assistant, run tools or workflows, or search."
      />
    );
  }
  const rate = (failed: number, all: number) => (all > 0 ? `${Math.round(((all - failed) / all) * 100)}% succeeded` : "—");
  const sources = Object.entries(data.executions_by_source).sort((a, b) => b[1] - a[1]);
  const sourceTotal = sources.reduce((sum, [, n]) => sum + n, 0);

  return (
    <>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Totals">
        <Tile label="AI requests" value={totals.ai_requests} />
        <Tile label="Tool executions" value={totals.tool_executions} hint={rate(totals.tool_failures, totals.tool_executions)} />
        <Tile label="Workflow runs" value={totals.workflow_runs} hint={rate(totals.workflow_failures, totals.workflow_runs)} />
        <Tile label="Searches" value={totals.searches} hint={`${formatNumber(totals.tasks_completed)} tasks completed`} />
      </ul>

      <div className="grid gap-3 lg:grid-cols-3">
        <DailyChart title="AI requests" valueLabel="requests" points={data.daily.map((d) => ({ date: d.date, value: d.ai_requests }))} />
        <DailyChart
          title="Tool executions"
          valueLabel="runs"
          failedLabel="failed"
          points={data.daily.map((d) => ({ date: d.date, value: d.tool_executions, failed: d.tool_failures }))}
        />
        <DailyChart
          title="Workflow runs"
          valueLabel="runs"
          failedLabel="failed"
          points={data.daily.map((d) => ({ date: d.date, value: d.workflow_runs, failed: d.workflow_failures }))}
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Top tools">
          <DataTable
            empty="No tool executions in this period."
            head={["Tool", "Runs", "Failed", "Avg time"]}
            rows={data.top_tools.map((t) => [
              <span key="n" className="block min-w-0">
                <span className="block truncate font-medium">{t.tool}</span>
                <span className="block truncate text-xs text-muted-foreground">{t.server}</span>
              </span>,
              formatNumber(t.executions),
              <span key="f" className={t.failures > 0 ? "text-danger" : undefined}>{formatNumber(t.failures)}</span>,
              formatDuration(t.avg_duration_ms),
            ])}
          />
        </Section>
        <Section title="Top workflows">
          <DataTable
            empty="No workflow runs in this period."
            head={["Workflow", "Runs", "Failed", "Avg time"]}
            rows={data.top_workflows.map((w) => [
              <span key="n" className="block truncate font-medium">{w.name}</span>,
              formatNumber(w.runs),
              <span key="f" className={w.failures > 0 ? "text-danger" : undefined}>{formatNumber(w.failures)}</span>,
              w.avg_duration_seconds === null ? "—" : formatDuration(w.avg_duration_seconds * 1000),
            ])}
          />
        </Section>
        <Section title="Tool executions by source">
          {sources.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">No tool executions in this period.</p>
          ) : (
            <ul className="space-y-2.5 rounded-lg border bg-card p-4" aria-label="Tool executions by source">
              {sources.map(([source, n]) => (
                <li key={source} className="space-y-1">
                  <div className="flex justify-between gap-2 text-sm">
                    <span>{SOURCE_LABELS[source] ?? humanize(source)}</span>
                    <span className="tabular-nums text-muted-foreground">{formatNumber(n)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-muted" aria-hidden>
                    <div className="h-full rounded-full bg-primary" style={{ width: `${(n / sourceTotal) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Members">
          <DataTable
            empty="No member activity in this period."
            head={["Member", "AI requests", "Tool runs"]}
            rows={data.members.map((m) => [
              <span key="n" className="block truncate font-medium">{m.name}</span>,
              formatNumber(m.ai_requests),
              formatNumber(m.tool_executions),
            ])}
          />
        </Section>
      </div>
    </>
  );
}

function Tile({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <li className="min-w-0 rounded-lg border bg-card p-4">
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{formatNumber(value)}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</p>}
    </li>
  );
}

function DataTable({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (rows.length === 0) {
    return <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="rounded-lg border">
      <Table className="table-fixed">
        <TableHeader>
          <TableRow>
            {head.map((h, i) => (
              <TableHead key={h} className={i === 0 ? "w-[45%]" : "text-right"}>
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((cells, r) => (
            <TableRow key={r}>
              {cells.map((cell, i) => (
                <TableCell key={i} className={i === 0 ? "max-w-0" : "text-right tabular-nums"}>
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
