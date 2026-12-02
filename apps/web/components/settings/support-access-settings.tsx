"use client";

import { LifeBuoy } from "lucide-react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import type { SupportGrant, SupportGrantStatus } from "@/lib/api/types";
import { useDecideSupportGrant, useSupportGrants } from "@/lib/commercial-queries";
import { formatDateTime } from "@/lib/format";
import { SettingsCard } from "./settings-card";

export const GRANT_STATUS: Record<SupportGrantStatus, { label: string; tone: "warning" | "success" | "neutral" | "danger" }> = {
  requested: { label: "Waiting for approval", tone: "warning" },
  approved: { label: "Active", tone: "success" },
  denied: { label: "Denied", tone: "neutral" },
  revoked: { label: "Revoked", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
};

/** "2 h 15 min left" style countdown text for an active grant. */
export function timeLeft(expiresAt: string | null, now: number = Date.now()): string {
  if (!expiresAt) return "";
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return "expired";
  const minutes = Math.ceil(ms / 60_000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min left`;
  return m === 0 ? `${h} h left` : `${h} h ${m} min left`;
}

export function SupportAccessSettings() {
  const { workspaceId, workspace, can } = useWorkspaceContext();
  const allowed = can("workspace.update");
  const grants = useSupportGrants(workspaceId, allowed);
  const isOwner = workspace.role === "owner";

  if (!allowed) {
    return (
      <SettingsCard
        title="Support access"
        description="Only workspace owners and admins can see OmniDesk support-access requests."
      />
    );
  }

  return (
    <SettingsCard
      title="Support access"
      description={
        <>
          OmniDesk support can only look at this workspace&apos;s diagnostics — integration health and error logs, never
          your content — after an owner approves a request. Access ends on its own and every view is in the audit log.
          {!isOwner && " Only owners can approve, deny or revoke."}
        </>
      }
    >
      {grants.isPending ? (
        <TableSkeleton rows={2} columns={3} />
      ) : grants.isError ? (
        <ErrorState compact error={grants.error} onRetry={() => grants.refetch()} />
      ) : grants.data.length === 0 ? (
        <EmptyState icon={LifeBuoy} title="No requests" description="Support-access requests from OmniDesk appear here." />
      ) : (
        <ul className="divide-y rounded-md border" aria-label="Support-access requests">
          {grants.data.map((grant) => (
            <GrantRow key={grant.id} grant={grant} isOwner={isOwner} />
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}

function GrantRow({ grant, isOwner }: { grant: SupportGrant; isOwner: boolean }) {
  const { workspaceId } = useWorkspaceContext();
  const decide = useDecideSupportGrant(workspaceId);
  const status = GRANT_STATUS[grant.status];
  const who = grant.admin?.full_name || grant.admin?.email || "OmniDesk support";
  const run = (action: "approve" | "deny" | "revoke", done: string) =>
    decide.mutate(
      { id: grant.id, action },
      { onSuccess: () => toast.success(done), onError: (error) => toast.error(errorMessage(error)) },
    );

  return (
    <li className="space-y-2 p-3" aria-label={`Request from ${who}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{who}</span>
        {grant.admin?.email && grant.admin.full_name && (
          <span className="text-xs text-muted-foreground">{grant.admin.email}</span>
        )}
        <Pill tone={status.tone}>{status.label}</Pill>
        {grant.status === "approved" && <span className="text-xs text-muted-foreground">{timeLeft(grant.expires_at)}</span>}
      </div>
      <p className="text-sm break-words">{grant.reason}</p>
      <p className="text-xs text-muted-foreground">
        Asked {formatDateTime(grant.requested_at)} for {grant.hours} h
        {grant.decided_by && (
          <>
            {" "}
            · {status.label.toLowerCase()} by {grant.decided_by.full_name || grant.decided_by.email}
          </>
        )}
        {grant.status === "approved" && grant.expires_at && <> · ends {formatDateTime(grant.expires_at)}</>}
      </p>
      {isOwner && grant.status === "requested" && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={decide.isPending} onClick={() => run("approve", `Access approved for ${grant.hours} h.`)}>
            Approve for {grant.hours} h
          </Button>
          <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => run("deny", "Request denied.")}>
            Deny
          </Button>
        </div>
      )}
      {isOwner && grant.status === "approved" && (
        <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => run("revoke", "Access revoked.")}>
          Revoke access now
        </Button>
      )}
    </li>
  );
}
