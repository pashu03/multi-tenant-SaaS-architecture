"use client";

import { Activity, Bell, Lock, Search, Settings2 } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useState } from "react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { JsonView } from "@/components/common/json-view";
import { PageHeader } from "@/components/common/page-header";
import { RelativeTime } from "@/components/common/relative-time";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { NotificationInbox } from "@/components/notifications/notification-inbox";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AuditLog as AuditLogEntry } from "@/lib/api/types";
import { formatDateTime, humanize } from "@/lib/format";
import { useAuditLogs } from "@/lib/queries";

type View = "inbox" | "audit";

export function ActivityPage() {
  const { can, workspaceId } = useWorkspaceContext();
  const allowed = can("audit.read");
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requested = params.get("view");
  const view: View = requested === "audit" && allowed ? "audit" : requested === "inbox" || !allowed ? "inbox" : "audit";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity & Notifications"
        description={
          allowed
            ? "Your notification inbox, and an append-only audit trail of security-relevant actions in this workspace."
            : "Your notification inbox for this workspace."
        }
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={`/w/${workspaceId}/settings?tab=notifications`}>
              <Settings2 /> Notification preferences
            </Link>
          </Button>
        }
      />
      <Tabs value={view} onValueChange={(v) => router.replace(`${pathname}?view=${v}`, { scroll: false })}>
        <TabsList>
          <TabsTrigger value="inbox">
            <Bell /> Inbox
          </TabsTrigger>
          <TabsTrigger value="audit" disabled={!allowed} title={allowed ? undefined : "Owners and admins only"}>
            {allowed ? <Activity /> : <Lock />} Audit log
          </TabsTrigger>
        </TabsList>
        <TabsContent value="inbox" className="pt-4">
          <NotificationInbox className="max-w-3xl rounded-lg border" />
        </TabsContent>
        <TabsContent value="audit" className="pt-4">
          {allowed && <AuditLog />}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function AuditLog() {
  const { workspaceId } = useWorkspaceContext();
  const [action, setAction] = useState("");
  const deferredAction = useDeferredValue(action.trim());
  const logs = useAuditLogs(workspaceId, deferredAction, true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const rows = logs.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="Filter by action, e.g. mcp.server"
          aria-label="Filter by action"
          className="pl-8"
        />
      </div>
      {logs.isPending ? (
        <TableSkeleton rows={8} columns={4} />
      ) : logs.isError ? (
        <ErrorState error={logs.error} onRetry={() => logs.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={Activity} title={deferredAction ? "No matching activity" : "No activity yet"} />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-52">Action</TableHead>
                  <TableHead className="min-w-40">Actor</TableHead>
                  <TableHead className="hidden md:table-cell">Target</TableHead>
                  <TableHead className="hidden lg:table-cell">IP address</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((log) => (
                  <ActivityRow
                    key={log.id}
                    log={log}
                    expanded={expanded === log.id}
                    onToggle={() => setExpanded((id) => (id === log.id ? null : log.id))}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
          {logs.hasNextPage && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={() => logs.fetchNextPage()} disabled={logs.isFetchingNextPage}>
                {logs.isFetchingNextPage && <Spinner />}
                Load more
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ActivityRow({ log, expanded, onToggle }: { log: AuditLogEntry; expanded: boolean; onToggle: () => void }) {
  const hasMetadata = log.metadata && Object.keys(log.metadata).length > 0;
  return (
    <>
      <TableRow>
        <TableCell>
          <button
            type="button"
            onClick={onToggle}
            disabled={!hasMetadata}
            aria-expanded={hasMetadata ? expanded : undefined}
            className="text-left enabled:hover:underline"
          >
            <span className="block text-sm">{humanize(log.action)}</span>
            <span className="block font-mono text-[11px] text-muted-foreground">{log.action}</span>
          </button>
        </TableCell>
        <TableCell>
          {log.actor ? (
            <span className="block max-w-56 truncate text-sm">{log.actor.full_name || log.actor.email}</span>
          ) : (
            <Pill>{humanize(log.actor_type)}</Pill>
          )}
        </TableCell>
        <TableCell className="hidden text-xs md:table-cell">
          {log.target_type ? (
            <>
              {humanize(log.target_type)}
              {log.target_id && <span className="block max-w-48 truncate font-mono text-[11px] text-muted-foreground">{log.target_id}</span>}
            </>
          ) : (
            "—"
          )}
        </TableCell>
        <TableCell className="hidden font-mono text-xs lg:table-cell">{log.ip_address ?? "—"}</TableCell>
        <TableCell className="text-xs text-muted-foreground" title={formatDateTime(log.created_at)}>
          <RelativeTime value={log.created_at} />
        </TableCell>
      </TableRow>
      {expanded && hasMetadata && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={5} className="bg-muted/20">
            <JsonView value={log.metadata} label="metadata" maxHeight="16rem" />
          </TableCell>
        </TableRow>
      )}
    </>
  );
}
