"use client";

import { History, LifeBuoy } from "lucide-react";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { GRANT_STATUS, timeLeft } from "@/components/settings/support-access-settings";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAdminAudit, useMySupportGrants } from "@/lib/admin-queries";
import { formatDateTime } from "@/lib/format";

const ACTION_LABELS: Record<string, string> = {
  "admin.user_suspended": "Suspended an account",
  "admin.user_reactivated": "Reactivated an account",
  "billing.plan_assigned": "Assigned a plan",
  "support.requested": "Requested support access",
  "support.approved": "Approved support access",
  "support.denied": "Denied support access",
  "support.revoked": "Revoked support access",
  "support.viewed": "Viewed workspace diagnostics",
};

function describe(metadata: Record<string, unknown> | null): string {
  if (!metadata) return "";
  const parts: string[] = [];
  if (typeof metadata.email === "string") parts.push(metadata.email);
  if (typeof metadata.from === "string" && typeof metadata.to === "string") parts.push(`${metadata.from} → ${metadata.to}`);
  if (typeof metadata.hours === "number") parts.push(`${metadata.hours} h`);
  if (typeof metadata.reason === "string") parts.push(`“${metadata.reason}”`);
  return parts.join(" · ");
}

export function AdminAudit() {
  const audit = useAdminAudit();
  const rows = audit.data?.pages.flatMap((p) => p.items) ?? [];
  if (audit.isPending) return <TableSkeleton rows={6} columns={3} />;
  if (audit.isError) return <ErrorState error={audit.error} onRetry={() => audit.refetch()} />;
  if (rows.length === 0) {
    return <EmptyState icon={History} title="No administrator actions yet" description="Suspensions, plan assignments and support access appear here." />;
  }
  return (
    <div className="space-y-4">
      <ul className="divide-y rounded-lg border" aria-label="Administrator audit log">
        {rows.map((log) => (
          <li key={log.id} className="space-y-0.5 p-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-medium">{ACTION_LABELS[log.action] ?? log.action}</span>
              <time className="text-xs text-muted-foreground" dateTime={log.created_at}>
                {formatDateTime(log.created_at)}
              </time>
            </div>
            <p className="text-xs break-words text-muted-foreground">
              {log.actor?.email ?? (log.actor_type === "system" ? "System" : "Unknown")}
              {describe(log.metadata) && <> · {describe(log.metadata)}</>}
            </p>
          </li>
        ))}
      </ul>
      {audit.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="outline" disabled={audit.isFetchingNextPage} onClick={() => audit.fetchNextPage()}>
            {audit.isFetchingNextPage && <Spinner />} Load more
          </Button>
        </div>
      )}
    </div>
  );
}

export function AdminSupportGrants() {
  const grants = useMySupportGrants();
  if (grants.isPending) return <TableSkeleton rows={3} columns={3} />;
  if (grants.isError) return <ErrorState error={grants.error} onRetry={() => grants.refetch()} />;
  if (grants.data.length === 0) {
    return (
      <EmptyState
        icon={LifeBuoy}
        title="No support-access requests"
        description="Request access from a workspace's details on the Workspaces tab."
      />
    );
  }
  return (
    <ul className="divide-y rounded-lg border" aria-label="Your support-access requests">
      {grants.data.map((g) => {
        const status = GRANT_STATUS[g.status];
        return (
          <li key={g.id} className="space-y-1 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{g.workspace_name ?? g.workspace_id}</span>
              <Pill tone={status.tone}>{status.label}</Pill>
              {g.status === "approved" && <span className="text-xs text-muted-foreground">{timeLeft(g.expires_at)}</span>}
            </div>
            <p className="break-words text-muted-foreground">{g.reason}</p>
            <p className="text-xs text-muted-foreground">
              Asked {formatDateTime(g.requested_at)} for {g.hours} h
              {g.decided_by && <> · decided by {g.decided_by.full_name || g.decided_by.email}</>}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
