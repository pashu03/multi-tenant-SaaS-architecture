"use client";

import { History } from "lucide-react";
import { useState } from "react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { RelativeTime } from "@/components/common/relative-time";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { EXECUTION_STATUS_OPTIONS, ExecutionStatusBadge } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Execution, ExecutionStatus } from "@/lib/api/types";
import { formatDuration, humanize } from "@/lib/format";
import { useExecutions } from "@/lib/queries";
import { ExecutionPanel } from "./execution-panel";

export function ExecutionsTable({
  serverId,
  initialStatus = "",
  showServer = true,
}: {
  serverId?: string;
  initialStatus?: ExecutionStatus | "";
  showServer?: boolean;
}) {
  const { workspaceId } = useWorkspaceContext();
  const [status, setStatus] = useState<ExecutionStatus | "">(initialStatus);
  const [selected, setSelected] = useState<Execution | null>(null);
  const executions = useExecutions(workspaceId, { server_id: serverId, status });
  const rows = executions.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Select value={status || "all"} onValueChange={(v) => setStatus(v === "all" ? "" : (v as ExecutionStatus))}>
          <SelectTrigger className="w-48" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {EXECUTION_STATUS_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {executions.isFetching && !executions.isPending && <Spinner className="text-muted-foreground" />}
      </div>

      {executions.isPending ? (
        <TableSkeleton rows={5} columns={5} />
      ) : executions.isError ? (
        <ErrorState error={executions.error} onRetry={() => executions.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={History}
          title={status ? "No executions with this status" : "No executions yet"}
          description="Tool calls appear here with their arguments, results and approval trail."
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-56">Tool</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Source</TableHead>
                  <TableHead className="hidden md:table-cell">Requested by</TableHead>
                  <TableHead className="hidden sm:table-cell">Duration</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((execution) => (
                  <TableRow
                    key={execution.id}
                    className="cursor-pointer"
                    onClick={() => setSelected(execution)}
                  >
                    <TableCell>
                      <button
                        type="button"
                        className="block max-w-80 text-left focus-visible:underline"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelected(execution);
                        }}
                      >
                        <span className="block truncate font-mono text-xs font-medium">{execution.qualified_name}</span>
                        {showServer && <span className="block truncate text-xs text-muted-foreground">{execution.server_name}</span>}
                      </button>
                    </TableCell>
                    <TableCell>
                      <ExecutionStatusBadge status={execution.status} />
                    </TableCell>
                    <TableCell className="hidden text-xs md:table-cell">{humanize(execution.source)}</TableCell>
                    <TableCell className="hidden max-w-40 truncate text-xs md:table-cell">
                      {execution.requested_by?.full_name ?? "—"}
                    </TableCell>
                    <TableCell className="hidden text-xs tabular-nums sm:table-cell">{formatDuration(execution.duration_ms)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <RelativeTime value={execution.created_at} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {executions.hasNextPage && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={() => executions.fetchNextPage()} disabled={executions.isFetchingNextPage}>
                {executions.isFetchingNextPage && <Spinner />}
                Load more
              </Button>
            </div>
          )}
        </>
      )}

      <Sheet open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          {selected && (
            <>
              <SheetHeader className="border-b">
                <SheetTitle className="font-mono text-sm break-all">{selected.qualified_name}</SheetTitle>
                <SheetDescription>Execution {selected.id}</SheetDescription>
              </SheetHeader>
              <div className="px-4 pb-6">
                <ExecutionPanel key={selected.id} execution={selected} />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
