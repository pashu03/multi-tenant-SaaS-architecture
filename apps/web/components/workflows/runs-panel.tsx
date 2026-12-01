"use client";

import { ExternalLink, History } from "lucide-react";
import Link from "next/link";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { RelativeTime } from "@/components/common/relative-time";
import { ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { WorkflowRunDetail } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { useWorkflowRuns } from "@/lib/workflow-queries";
import { RunHeaderActions, RunStatusPill, StepCard, triggerLabel } from "./run-view";

export function RunsPanel({
  workflowId,
  selectedRunId,
  onSelect,
  run,
  runVersion,
}: {
  workflowId: string;
  selectedRunId: string | null;
  onSelect: (runId: string | null) => void;
  run: WorkflowRunDetail | undefined;
  runVersion: number;
}) {
  const { workspaceId } = useWorkspaceContext();
  const runs = useWorkflowRuns(workspaceId, workflowId);
  const items = runs.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      {selectedRunId && run && (
        <section aria-label="Selected run" className="space-y-2 rounded-lg border bg-muted/20 p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <RunStatusPill status={run.status} />
            <span className="text-xs text-muted-foreground">
              {triggerLabel(run.trigger)} · <RelativeTime value={run.created_at} />
            </span>
            <Button variant="ghost" size="xs" className="ml-auto" onClick={() => onSelect(null)}>
              Clear
            </Button>
          </div>
          {run.version !== runVersion && (
            <p className="text-xs text-muted-foreground">This run used version {run.version}; the canvas shows the current version.</p>
          )}
          {run.error && (
            <p className="text-xs text-danger">
              {run.error.code}: {run.error.message}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <RunHeaderActions run={run} />
            <Button size="sm" variant="ghost" asChild>
              <Link href={`/w/${workspaceId}/workflows/${workflowId}/runs/${run.id}`}>
                Open run <ExternalLink />
              </Link>
            </Button>
          </div>
          {run.steps.length > 0 && (
            <ol className="space-y-1.5" aria-label="Run steps">
              {run.steps.map((step) => (
                <StepCard key={step.id} step={step} graph={run.graph} runId={run.id} compact />
              ))}
            </ol>
          )}
        </section>
      )}

      <section aria-label="Recent runs" className="space-y-2">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Recent runs</h3>
        {runs.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : runs.isError ? (
          <ErrorState error={runs.error} onRetry={() => runs.refetch()} compact />
        ) : items.length === 0 ? (
          <p className="flex items-center gap-2 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
            <History className="size-4" aria-hidden /> No runs yet. Use Test run to try it.
          </p>
        ) : (
          <ul className="space-y-1">
            {items.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => onSelect(r.id)}
                  aria-pressed={r.id === selectedRunId}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md border px-2.5 py-2 text-left text-sm hover:bg-muted/50",
                    r.id === selectedRunId && "border-primary/50 bg-primary/5",
                  )}
                >
                  <RunStatusPill status={r.status} />
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {triggerLabel(r.trigger)} · v{r.version}
                  </span>
                  <RelativeTime value={r.created_at} className="text-xs text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {runs.hasNextPage && (
          <Button variant="outline" size="sm" className="w-full" disabled={runs.isFetchingNextPage} onClick={() => runs.fetchNextPage()}>
            Load more
          </Button>
        )}
      </section>
    </div>
  );
}
