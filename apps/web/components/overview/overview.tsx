"use client";

import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Blocks,
  CalendarDays,
  Clock,
  GitBranch,
  History,
  Inbox,
  LayoutGrid,
  type LucideIcon,
  Plug,
  Plus,
  TriangleAlert,
  RotateCcw,
  Server,
  Sparkles,
  UserPlus,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { AppIcon } from "@/components/applications/app-icon";
import { PageHeader } from "@/components/common/page-header";
import { RelativeTime } from "@/components/common/relative-time";
import { ErrorState } from "@/components/common/states";
import { ExecutionStatusBadge, Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { Overview as OverviewData, Permission, User, WorkspaceDetail } from "@/lib/api/types";
import { firstName, formatNumber, humanize } from "@/lib/format";
import { formatLimit, limitLabel } from "@/lib/plans";
import { useConnections, useMe, useOverview } from "@/lib/queries";
import { useUIEvents, useUIStore, type OverviewWidgetKey } from "@/lib/stores/ui";
import { cn } from "@/lib/utils";

interface WidgetDef {
  key: OverviewWidgetKey;
  title: string;
  icon: LucideIcon;
  wide?: boolean;
}

const WIDGETS: Record<OverviewWidgetKey, WidgetDef> = {
  mcp_health: { key: "mcp_health", title: "MCP server health", icon: Server },
  tool_registry: { key: "tool_registry", title: "Tool registry", icon: Wrench },
  executions: { key: "executions", title: "Executions · last 24h", icon: History },
  approvals: { key: "approvals", title: "Pending approvals", icon: Clock },
  recent_executions: { key: "recent_executions", title: "Recent executions", icon: History, wide: true },
  recent_activity: { key: "recent_activity", title: "Recent activity", icon: LayoutGrid, wide: true },
  plan_usage: { key: "plan_usage", title: "Plan & usage", icon: Blocks },
  quick_actions: { key: "quick_actions", title: "Quick actions", icon: Plus },
  email: { key: "email", title: "Important email", icon: Inbox },
  calendar: { key: "calendar", title: "Upcoming meetings", icon: CalendarDays },
  github: { key: "github", title: "Repository activity", icon: GitBranch },
  briefing: { key: "briefing", title: "AI daily briefing", icon: Sparkles },
};

function greeting(date: Date) {
  const hour = date.getHours();
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function OverviewPage() {
  const { workspace, workspaceId } = useWorkspaceContext();
  const me = useMe();
  const overview = useOverview(workspaceId);
  const order = useUIStore((s) => s.widgetOrder);
  const hidden = useUIStore((s) => s.hiddenWidgets);
  const [now] = useState(() => new Date());

  const visible = order.filter((key) => !hidden.includes(key));

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${greeting(now)}${me.data ? `, ${firstName(me.data.full_name)}` : ""}`}
        description={`Here's what's happening in ${workspace.name}. Everything below is live data from this workspace.`}
        actions={<CustomizeWidgets />}
      />
      {overview.data && <ConnectAppsBanner apps={overview.data.apps} base={`/w/${workspaceId}`} />}
      {overview.isError ? (
        <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {visible.map((key) => (
            <WidgetFrame key={key} def={WIDGETS[key]}>
              {overview.isPending ? (
                <WidgetSkeleton />
              ) : (
                <WidgetBody widgetKey={key} data={overview.data} workspace={workspace} user={me.data} />
              )}
            </WidgetFrame>
          ))}
          {visible.length === 0 && (
            <div className="col-span-full rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
              All widgets are hidden. Use <span className="font-medium text-foreground">Customize</span> to show some.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function WidgetFrame({ def, children }: { def: WidgetDef; children: ReactNode }) {
  return (
    <section
      aria-label={def.title}
      className={cn("flex min-h-36 flex-col rounded-lg border bg-card", def.wide && "sm:col-span-2")}
    >
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <def.icon className="size-4 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-medium">{def.title}</h2>
      </header>
      <div className="flex flex-1 flex-col p-4">{children}</div>
    </section>
  );
}

function WidgetSkeleton() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-7 w-16" />
      <Skeleton className="h-3 w-2/3" />
      <Skeleton className="h-3 w-1/2" />
    </div>
  );
}

function Metric({ value, label, tone }: { value: ReactNode; label: string; tone?: "danger" | "warning" | "success" }) {
  return (
    <div>
      <p
        className={cn(
          "text-2xl font-semibold tracking-tight tabular-nums",
          tone === "danger" && "text-danger",
          tone === "warning" && "text-warning",
          tone === "success" && "text-success",
        )}
      >
        {value}
      </p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

function FooterLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="mt-auto inline-flex items-center gap-1 pt-3 text-xs font-medium text-primary hover:underline">
      {children} <ArrowRight className="size-3" aria-hidden />
    </Link>
  );
}

const PRIORITY_APPS: { key: string; name: string }[] = [
  { key: "github", name: "GitHub" },
  { key: "gmail", name: "Gmail" },
  { key: "linkedin", name: "LinkedIn" },
  { key: "google_calendar", name: "Google Calendar" },
  { key: "google_drive", name: "Google Drive" },
  { key: "google_sheets", name: "Google Sheets" },
  { key: "telegram", name: "Telegram" },
];

/** First thing on the dashboard: get the person's own apps connected, or flag ones that need attention. */
function ConnectAppsBanner({ apps, base }: { apps: OverviewData["apps"]; base: string }) {
  if (apps.mine_expired > 0) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/30 bg-danger/5 p-4">
        <TriangleAlert className="size-5 text-danger" aria-hidden />
        <p className="flex-1 text-sm">
          <span className="font-medium">
            {apps.mine_expired === 1 ? "One of your apps needs" : `${apps.mine_expired} of your apps need`} reconnecting.
          </span>{" "}
          The app stopped accepting OmniDesk&apos;s access, so its actions are paused.
        </p>
        <Button size="sm" asChild>
          <Link href={`${base}/applications`}>Reconnect</Link>
        </Button>
      </div>
    );
  }
  if (apps.mine > 0) return null;
  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-gradient-to-br from-primary/5 via-card to-card p-5 sm:flex-row sm:items-center">
      <div className="flex -space-x-2">
        {PRIORITY_APPS.map((app) => (
          <span key={app.key} className="rounded-lg ring-2 ring-card">
            <AppIcon appKey={app.key} name={app.name} />
          </span>
        ))}
      </div>
      <div className="flex-1">
        <p className="font-semibold">Connect your apps</p>
        <p className="text-sm text-muted-foreground">
          Bring GitHub, Gmail, LinkedIn, Google Calendar, Drive, Sheets and Telegram into one place. You sign in on each
          app&apos;s own site, and only you can use what you connect.
        </p>
      </div>
      <Button asChild>
        <Link href={`${base}/applications`}>
          <Plug /> Connect apps
        </Link>
      </Button>
    </div>
  );
}

/** Widget for an app-backed feed: links to the real connection instead of showing sample data. */
function AppWidget({ appKey, name, connectedBody, body, base }: {
  appKey: string;
  name: string;
  body: string;
  connectedBody: string;
  base: string;
}) {
  const { workspaceId } = useWorkspaceContext();
  const connections = useConnections(workspaceId);
  const mine = (connections.data ?? []).find((c) => c.is_mine && c.connector_key === appKey);
  return (
    <div className="flex flex-1 flex-col gap-2 text-sm">
      <div className="flex items-center gap-2">
        <AppIcon appKey={appKey} name={name} size="sm" />
        {mine ? <Pill tone="success">Connected</Pill> : <Pill tone="neutral">Not connected</Pill>}
      </div>
      <p className="text-xs text-muted-foreground">{mine ? connectedBody.replace("{account}", mine.account_label) : body}</p>
      <FooterLink href={`${base}/applications`}>{mine ? `Open ${name}` : `Connect ${name}`}</FooterLink>
    </div>
  );
}

function ComingSoon({ title, body, phase }: { title: string; body: string; phase: number }) {
  return (
    <div className="flex flex-1 flex-col justify-center gap-2 text-sm">
      <Pill tone="neutral" className="w-fit">
        Available in Phase {phase}
      </Pill>
      <p className="font-medium">{title}</p>
      <p className="text-xs text-muted-foreground">{body}</p>
    </div>
  );
}

function WidgetBody({
  widgetKey,
  data,
  workspace,
}: {
  widgetKey: OverviewWidgetKey;
  data: OverviewData;
  workspace: WorkspaceDetail;
  user: User | undefined;
}) {
  const base = `/w/${workspace.id}`;
  const can = (p: Permission) => workspace.permissions.includes(p);

  switch (widgetKey) {
    case "mcp_health":
      if (data.mcp.servers === 0)
        return (
          <div className="flex flex-1 flex-col gap-2 text-sm">
            <p className="text-muted-foreground">No MCP servers registered yet.</p>
            {can("mcp.manage") ? (
              <Button size="sm" variant="outline" asChild className="w-fit">
                <Link href={`${base}/mcp-servers`}>
                  <Plus /> Add MCP server
                </Link>
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">Ask an admin to register one.</p>
            )}
          </div>
        );
      return (
        <>
          <div className="flex gap-6">
            <Metric value={data.mcp.servers} label="Servers" />
            <Metric value={data.mcp.healthy} label="Healthy" tone="success" />
            <Metric value={data.mcp.unhealthy} label="Unhealthy" tone={data.mcp.unhealthy > 0 ? "danger" : undefined} />
          </div>
          <FooterLink href={`${base}/mcp-servers`}>Manage servers</FooterLink>
        </>
      );
    case "tool_registry":
      return (
        <>
          <div className="flex gap-6">
            <Metric value={data.mcp.tools_enabled} label={`Enabled of ${data.mcp.tools_total}`} />
            <Metric
              value={data.mcp.tools_needing_review}
              label="Need review"
              tone={data.mcp.tools_needing_review > 0 ? "warning" : undefined}
            />
          </div>
          {data.mcp.tools_needing_review > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              New or changed tools stay disabled until an admin reviews them.
            </p>
          )}
          <FooterLink href={`${base}/mcp-servers`}>Review tools</FooterLink>
        </>
      );
    case "executions": {
      const dailyLimit = workspace.limits.tool_executions_daily;
      return (
        <>
          <div className="flex gap-6">
            <Metric value={formatNumber(data.executions.last_24h)} label="Executions" />
            <Metric
              value={formatNumber(data.executions.failed_24h)}
              label="Failed"
              tone={data.executions.failed_24h > 0 ? "danger" : undefined}
            />
          </div>
          {typeof dailyLimit === "number" && dailyLimit > 0 && (
            <div className="mt-3 space-y-1">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Today</span>
                <span className="tabular-nums">
                  {formatNumber(data.usage.tool_executions_today)} / {formatNumber(dailyLimit)}
                </span>
              </div>
              <Progress value={Math.min(100, (data.usage.tool_executions_today / dailyLimit) * 100)} aria-label="Daily tool executions used" />
            </div>
          )}
          <FooterLink href={`${base}/executions`}>Execution history</FooterLink>
        </>
      );
    }
    case "approvals":
      return (
        <>
          <Metric
            value={data.executions.pending_approvals}
            label={data.executions.pending_approvals === 1 ? "Execution awaiting approval" : "Executions awaiting approval"}
            tone={data.executions.pending_approvals > 0 ? "warning" : undefined}
          />
          <FooterLink href={`${base}/executions?status=pending_approval`}>
            {can("mcp.approve") ? "Review approvals" : "View pending"}
          </FooterLink>
        </>
      );
    case "recent_executions":
      if (data.recent_executions.length === 0)
        return <p className="text-sm text-muted-foreground">No tool executions yet. Run a tool from a server&apos;s Tools tab.</p>;
      return (
        <>
          <ul className="-mx-1 divide-y">
            {data.recent_executions.slice(0, 6).map((execution) => (
              <li key={execution.id} className="flex items-center gap-3 px-1 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs">{execution.qualified_name}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {execution.server_name} · {execution.requested_by?.full_name ?? humanize(execution.source)}
                  </p>
                </div>
                <ExecutionStatusBadge status={execution.status} />
                <RelativeTime value={execution.created_at} className="hidden w-20 text-right text-xs text-muted-foreground sm:block" />
              </li>
            ))}
          </ul>
          <FooterLink href={`${base}/executions`}>All executions</FooterLink>
        </>
      );
    case "recent_activity":
      if (data.recent_activity.length === 0) return <p className="text-sm text-muted-foreground">No activity recorded yet.</p>;
      return (
        <>
          <ul className="-mx-1 divide-y">
            {data.recent_activity.slice(0, 6).map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 px-1 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{humanize(entry.action)}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {entry.actor?.full_name ?? entry.actor?.email ?? humanize(entry.actor_type)}
                  </p>
                </div>
                <RelativeTime value={entry.created_at} className="text-xs text-muted-foreground" />
              </li>
            ))}
          </ul>
          {can("audit.read") && <FooterLink href={`${base}/activity`}>Full audit log</FooterLink>}
        </>
      );
    case "plan_usage": {
      const rows: { key: string; used: number }[] = [
        { key: "mcp_servers", used: workspace.usage.mcp_servers ?? data.mcp.servers },
        { key: "members_per_workspace", used: workspace.usage.members ?? data.members },
      ];
      return (
        <>
          <p className="text-sm">
            <span className="font-medium">{data.plan.name}</span> plan
          </p>
          <div className="mt-3 space-y-3">
            {rows.map((row) => {
              const limit = workspace.limits[row.key];
              return (
                <div key={row.key} className="space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{limitLabel(row.key)}</span>
                    <span className="tabular-nums">
                      {row.used} / {formatLimit(limit)}
                    </span>
                  </div>
                  {typeof limit === "number" && limit > 0 && (
                    <Progress value={Math.min(100, (row.used / limit) * 100)} aria-label={`${limitLabel(row.key)} used`} />
                  )}
                </div>
              );
            })}
          </div>
          {can("billing.read") && <FooterLink href={`${base}/billing`}>Billing & plans</FooterLink>}
        </>
      );
    }
    case "quick_actions":
      return <QuickActions base={base} canManageMcp={can("mcp.manage")} canInvite={can("members.invite")} />;
    case "email":
      return (
        <AppWidget
          appKey="gmail"
          name="Gmail"
          base={base}
          body="Connect Gmail to search, read, draft and send email from OmniDesk."
          connectedBody="{account} is connected. Search, read, draft or send mail from its actions. An automatic inbox digest comes with the AI briefing."
        />
      );
    case "calendar":
      return (
        <AppWidget
          appKey="google_calendar"
          name="Google Calendar"
          base={base}
          body="Connect Google Calendar to list upcoming events and create or cancel them."
          connectedBody="{account} is connected. List upcoming events or create one from its actions."
        />
      );
    case "github":
      return (
        <AppWidget
          appKey="github"
          name="GitHub"
          base={base}
          body="Connect GitHub to see repositories, issues, pull requests and notifications."
          connectedBody="{account} is connected. List issues and pull requests, or open an issue from its actions."
        />
      );
    case "briefing":
      return (
        <ComingSoon
          phase={4}
          title="AI daily briefing"
          body="A summary generated from your connected apps by the AI Command Center, using the model you choose."
        />
      );
  }
}

function QuickActions({ base, canManageMcp, canInvite }: { base: string; canManageMcp: boolean; canInvite: boolean }) {
  const setCreateServerOpen = useUIEvents((s) => s.setCreateServerOpen);
  return (
    <div className="grid gap-1.5">
      {canManageMcp && (
        <Button variant="outline" size="sm" className="justify-start" asChild>
          <Link href={`${base}/mcp-servers`} onClick={() => setCreateServerOpen(true)}>
            <Server /> Add MCP server
          </Link>
        </Button>
      )}
      {canInvite && (
        <Button variant="outline" size="sm" className="justify-start" asChild>
          <Link href={`${base}/team`}>
            <UserPlus /> Invite a teammate
          </Link>
        </Button>
      )}
      <Button variant="outline" size="sm" className="justify-start" asChild>
        <Link href={`${base}/applications`}>
          <Blocks /> Browse applications
        </Link>
      </Button>
      <Button variant="outline" size="sm" className="justify-start" asChild>
        <Link href={`${base}/executions`}>
          <History /> Execution history
        </Link>
      </Button>
    </div>
  );
}

function CustomizeWidgets() {
  const order = useUIStore((s) => s.widgetOrder);
  const hidden = useUIStore((s) => s.hiddenWidgets);
  const toggle = useUIStore((s) => s.toggleWidget);
  const move = useUIStore((s) => s.moveWidget);
  const reset = useUIStore((s) => s.resetWidgets);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <LayoutGrid /> Customize
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <p className="text-sm font-medium">Dashboard widgets</p>
          <Button variant="ghost" size="xs" onClick={reset}>
            <RotateCcw /> Reset
          </Button>
        </div>
        <ul className="max-h-96 overflow-auto p-1">
          {order.map((key, index) => {
            const def = WIDGETS[key];
            const isVisible = !hidden.includes(key);
            return (
              <li key={key} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60">
                <Switch
                  size="sm"
                  checked={isVisible}
                  onCheckedChange={() => toggle(key)}
                  aria-label={`${isVisible ? "Hide" : "Show"} ${def.title}`}
                />
                <span className={cn("min-w-0 flex-1 truncate text-sm", !isVisible && "text-muted-foreground")}>{def.title}</span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Move ${def.title} up`}
                  disabled={index === 0}
                  onClick={() => move(key, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Move ${def.title} down`}
                  disabled={index === order.length - 1}
                  onClick={() => move(key, 1)}
                >
                  <ArrowDown />
                </Button>
              </li>
            );
          })}
        </ul>
        <p className="border-t px-3 py-2 text-[11px] text-muted-foreground">Saved in this browser.</p>
      </PopoverContent>
    </Popover>
  );
}
