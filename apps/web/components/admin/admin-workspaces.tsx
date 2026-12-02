"use client";

import { Building2, Search, Stethoscope } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { GRANT_STATUS, timeLeft } from "@/components/settings/support-access-settings";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage, hasCode } from "@/lib/api/errors";
import type { AdminWorkspace, AdminWorkspaceDetail, Diagnostics } from "@/lib/api/types";
import {
  useAdminDiagnostics,
  useAdminWorkspace,
  useAdminWorkspaces,
  useAssignPlan,
  useRequestSupport,
} from "@/lib/admin-queries";
import { formatDate, formatDateTime, formatDuration, formatNumber, humanize } from "@/lib/format";
import { usePlans } from "@/lib/queries";
import { ReasonDialog } from "./reason-dialog";

const COUNT_LABELS: Record<string, string> = {
  mcp_servers: "MCP servers",
  connected_apps: "Connected apps",
  workflows: "Workflows",
  knowledge_documents: "Knowledge documents",
  tool_executions_30d: "Tool executions (30 days)",
  workflow_runs_30d: "Workflow runs (30 days)",
};

export function AdminWorkspaces({ selfId }: { selfId: string }) {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [plan, setPlan] = useState("all");
  const [selected, setSelected] = useState<string | null>(null);
  const plans = usePlans();
  const list = useAdminWorkspaces(q, plan === "all" ? "" : plan);
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const searchId = useId();

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <Field className="flex-1">
          <FieldLabel htmlFor={searchId} className="sr-only">
            Search workspaces
          </FieldLabel>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id={searchId}
              className="pl-8"
              placeholder="Search by name, slug or owner email"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </Field>
        <Select value={plan} onValueChange={setPlan}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Plan filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All plans</SelectItem>
            {plans.data?.map((p) => (
              <SelectItem key={p.key} value={p.key}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {list.isPending ? (
        <TableSkeleton rows={6} columns={4} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={Building2} title="No workspaces found" description={q ? "Try another search." : undefined} />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Workspace</TableHead>
                <TableHead className="hidden md:table-cell">Owner</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Members</TableHead>
                <TableHead className="hidden lg:table-cell">Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((w) => (
                <WorkspaceRow key={w.id} workspace={w} onOpen={() => setSelected(w.id)} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {list.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="outline" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            {list.isFetchingNextPage && <Spinner />} Load more
          </Button>
        </div>
      )}

      <Sheet open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-lg">
          {selected && <WorkspaceDetail id={selected} selfId={selfId} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function WorkspaceRow({ workspace: w, onOpen }: { workspace: AdminWorkspace; onOpen: () => void }) {
  return (
    <TableRow>
      <TableCell className="max-w-0 min-w-40">
        <button type="button" onClick={onOpen} className="block max-w-full text-left hover:underline">
          <span className="block truncate font-medium">{w.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {w.type === "team" ? "Team" : "Personal"}
            <span className="md:hidden"> · {w.owner?.email ?? "no owner"}</span>
          </span>
        </button>
      </TableCell>
      <TableCell className="hidden max-w-0 md:table-cell">
        <span className="block truncate">{w.owner?.email ?? "—"}</span>
      </TableCell>
      <TableCell>
        <span className="flex flex-wrap items-center gap-1">
          {humanize(w.plan_key)}
          {w.managed_by === "stripe" && <Pill tone="brand">Stripe</Pill>}
        </span>
      </TableCell>
      <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatNumber(w.members)}</TableCell>
      <TableCell className="hidden lg:table-cell">{formatDate(w.created_at)}</TableCell>
    </TableRow>
  );
}

function WorkspaceDetail({ id, selfId }: { id: string; selfId: string }) {
  const detail = useAdminWorkspace(id);
  if (detail.isPending) {
    return (
      <div className="flex justify-center p-10">
        <Spinner />
      </div>
    );
  }
  if (detail.isError) return <ErrorState className="m-4" error={detail.error} onRetry={() => detail.refetch()} />;
  return <DetailContent detail={detail.data} selfId={selfId} />;
}

function DetailContent({ detail, selfId }: { detail: AdminWorkspaceDetail; selfId: string }) {
  const [planOpen, setPlanOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const myGrants = detail.support_grants.filter((g) => g.admin?.id === selfId);
  const active = myGrants.find((g) => g.status === "approved");
  const waiting = myGrants.find((g) => g.status === "requested");

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="pr-6 break-words">{detail.name}</SheetTitle>
        <SheetDescription>
          {detail.type === "team" ? "Team" : "Personal"} workspace · owner {detail.owner?.email ?? "—"} · created{" "}
          {formatDate(detail.created_at)}
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-6 p-4">
        <section aria-label="Plan" className="space-y-2">
          <h3 className="text-sm font-semibold">Plan</h3>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{humanize(detail.plan_key)}</span>
            <Pill tone="neutral">{humanize(detail.subscription_status)}</Pill>
            <Pill tone={detail.managed_by === "stripe" ? "brand" : "neutral"}>
              {detail.managed_by === "stripe" ? "Paid through Stripe" : "Managed by OmniDesk"}
            </Pill>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={detail.managed_by === "stripe"}
            title={detail.managed_by === "stripe" ? "This workspace pays through Stripe" : undefined}
            onClick={() => setPlanOpen(true)}
          >
            Assign plan
          </Button>
        </section>

        <section aria-label="Usage counts" className="space-y-2">
          <h3 className="text-sm font-semibold">Counts</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Members</dt>
              <dd className="tabular-nums">{formatNumber(detail.members)}</dd>
            </div>
            {Object.entries(detail.counts).map(([key, value]) => (
              <div key={key}>
                <dt className="text-xs text-muted-foreground">{COUNT_LABELS[key] ?? humanize(key)}</dt>
                <dd className="tabular-nums">{formatNumber(value)}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-label="Support access" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Support access</h3>
            <Button size="sm" variant="outline" disabled={Boolean(active || waiting)} onClick={() => setSupportOpen(true)}>
              Request support access
            </Button>
          </div>
          {detail.support_grants.length === 0 ? (
            <p className="text-sm text-muted-foreground">No support-access requests.</p>
          ) : (
            <ul className="divide-y rounded-md border text-sm" aria-label="Support-access requests">
              {detail.support_grants.map((g) => (
                <li key={g.id} className="space-y-1 p-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{g.admin?.full_name || g.admin?.email || "Administrator"}</span>
                    <Pill tone={GRANT_STATUS[g.status].tone}>{GRANT_STATUS[g.status].label}</Pill>
                    {g.status === "approved" && <span className="text-xs text-muted-foreground">{timeLeft(g.expires_at)}</span>}
                  </div>
                  <p className="break-words text-muted-foreground">{g.reason}</p>
                </li>
              ))}
            </ul>
          )}
          {waiting && !active && (
            <p role="status" className="text-sm text-muted-foreground">
              Waiting for a workspace owner to approve your request. They were notified in the app and by email.
            </p>
          )}
          {active && (
            <Button size="sm" onClick={() => setShowDiagnostics((v) => !v)} aria-expanded={showDiagnostics}>
              <Stethoscope /> {showDiagnostics ? "Hide diagnostics" : "View diagnostics"}
            </Button>
          )}
        </section>

        {active && showDiagnostics && <DiagnosticsPanel workspaceId={detail.id} />}
      </div>

      <AssignPlanDialog detail={detail} open={planOpen} onOpenChange={setPlanOpen} />
      <RequestSupportDialog workspaceId={detail.id} open={supportOpen} onOpenChange={setSupportOpen} />
    </>
  );
}

function AssignPlanDialog({
  detail,
  open,
  onOpenChange,
}: {
  detail: AdminWorkspaceDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const plans = usePlans();
  const assign = useAssignPlan(detail.id);
  const [planKey, setPlanKey] = useState(detail.plan_key);
  const id = useId();
  return (
    <ReasonDialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) assign.reset();
      }}
      title="Assign a plan"
      description="For Enterprise contracts and complimentary plans. The workspace owners are notified and the change is in their audit log."
      confirmLabel="Assign plan"
      pending={assign.isPending}
      error={assign.isError ? errorMessage(assign.error) : null}
      canSubmit={planKey !== detail.plan_key}
      onSubmit={(reason) =>
        assign.mutate(
          { plan_key: planKey, reason },
          {
            onSuccess: (d) => {
              onOpenChange(false);
              toast.success(`${d.name} is now on the ${humanize(d.plan_key)} plan.`);
            },
          },
        )
      }
    >
      <Field>
        <FieldLabel htmlFor={id}>Plan</FieldLabel>
        <Select value={planKey} onValueChange={setPlanKey}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(plans.data ?? []).map((p) => (
              <SelectItem key={p.key} value={p.key}>
                {p.name}
              </SelectItem>
            ))}
            {!plans.data?.some((p) => p.key === detail.plan_key) && (
              <SelectItem value={detail.plan_key}>{humanize(detail.plan_key)}</SelectItem>
            )}
          </SelectContent>
        </Select>
      </Field>
    </ReasonDialog>
  );
}

function RequestSupportDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const request = useRequestSupport(workspaceId);
  const [hours, setHours] = useState("4");
  const id = useId();
  const n = Number(hours);
  const valid = Number.isInteger(n) && n >= 1 && n <= 72;
  return (
    <ReasonDialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) request.reset();
      }}
      title="Request support access"
      description="Read-only access to integration health and error logs (never content), after a workspace owner approves. Owners are notified in the app and by email."
      confirmLabel="Send request"
      minLength={10}
      pending={request.isPending}
      error={request.isError ? errorMessage(request.error) : !valid ? "Choose between 1 and 72 hours." : null}
      canSubmit={valid}
      onSubmit={(reason) =>
        request.mutate(
          { reason, hours: n },
          {
            onSuccess: () => {
              onOpenChange(false);
              toast.success("Request sent. You'll get access once an owner approves it.");
            },
          },
        )
      }
    >
      <Field>
        <FieldLabel htmlFor={id}>Duration (hours)</FieldLabel>
        <Input id={id} type="number" min={1} max={72} value={hours} onChange={(e) => setHours(e.target.value)} className="w-28" />
      </Field>
    </ReasonDialog>
  );
}

function DiagnosticsPanel({ workspaceId }: { workspaceId: string }) {
  const diagnostics = useAdminDiagnostics(workspaceId, true);
  if (diagnostics.isPending) {
    return (
      <div className="flex justify-center p-6">
        <Spinner />
      </div>
    );
  }
  if (diagnostics.isError) {
    if (hasCode(diagnostics.error, "support_access_required")) {
      return (
        <p role="status" className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          Access isn&apos;t active (it may have expired or been revoked). Request access again and wait for an owner to
          approve it.
        </p>
      );
    }
    return <ErrorState compact error={diagnostics.error} onRetry={() => diagnostics.refetch()} />;
  }
  return <DiagnosticsContent data={diagnostics.data} />;
}

function DiagnosticsContent({ data }: { data: Diagnostics }) {
  return (
    <section aria-label="Diagnostics" className="space-y-4 rounded-lg border bg-muted/30 p-3 text-sm">
      <p className="text-xs text-muted-foreground">
        Access ends {formatDateTime(data.expires_at)}. Every view is recorded in the workspace&apos;s audit log.
      </p>
      <DiagList
        title="MCP servers"
        empty="No MCP servers."
        items={data.mcp_servers.map((s) => ({
          key: s.name,
          head: s.name,
          tag: `${humanize(s.status)}${s.enabled ? "" : " · disabled"}`,
          bad: s.status === "unhealthy",
          detail: s.last_error ?? (s.consecutive_failures ? `${s.consecutive_failures} consecutive failures` : null),
        }))}
      />
      <DiagList
        title="Failed tool executions (7 days)"
        empty="No failed tool executions."
        items={data.failed_executions.map((e, i) => ({
          key: `${e.created_at}-${i}`,
          head: `${e.server} · ${e.tool}`,
          tag: `${humanize(e.source)} · ${formatDateTime(e.created_at)}`,
          bad: true,
          detail: [e.error_code, e.error_message, e.duration_ms !== null ? formatDuration(e.duration_ms) : null]
            .filter(Boolean)
            .join(" — "),
        }))}
      />
      <DiagList
        title="Failed workflow runs (7 days)"
        empty="No failed workflow runs."
        items={data.failed_workflow_runs.map((r, i) => ({
          key: `${r.created_at}-${i}`,
          head: r.workflow,
          tag: `${humanize(r.trigger)} · ${formatDateTime(r.created_at)}`,
          bad: true,
          detail: [r.error_code, r.error_node_id && `step ${r.error_node_id}`, r.error_message].filter(Boolean).join(" — "),
        }))}
      />
      <DiagList
        title="Failed documents"
        empty="No failed documents."
        items={data.failed_documents.map((d, i) => ({
          key: `${d.updated_at}-${i}`,
          head: `${humanize(d.source_type)}${d.mime_type ? ` (${d.mime_type})` : ""}`,
          tag: formatDateTime(d.updated_at),
          bad: true,
          detail: d.error,
        }))}
      />
      <DiagList
        title="Connected apps"
        empty="No connected apps."
        items={data.integrations.map((c, i) => ({
          key: `${c.connector}-${i}`,
          head: humanize(c.connector),
          tag: humanize(c.status),
          bad: c.status !== "active",
          detail: c.last_error,
        }))}
      />
    </section>
  );
}

function DiagList({
  title,
  empty,
  items,
}: {
  title: string;
  empty: string;
  items: { key: string; head: string; tag: string; bad: boolean; detail: string | null }[];
}) {
  return (
    <div className="space-y-1.5">
      <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h4>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li key={item.key} className="rounded-md border bg-card p-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium break-all">{item.head}</span>
                <Pill tone={item.bad ? "danger" : "neutral"}>{item.tag}</Pill>
              </div>
              {item.detail && <p className="mt-1 text-xs break-words text-muted-foreground">{item.detail}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
