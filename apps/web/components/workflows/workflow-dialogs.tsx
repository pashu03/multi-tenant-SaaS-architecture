"use client";

import { History, Play, RotateCcw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { RelativeTime } from "@/components/common/relative-time";
import { ErrorState } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { downloadFile, isApiError } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import type { TriggerKind, WorkflowDetail } from "@/lib/api/types";
import { useRestoreWorkflowVersion, useStartWorkflowRun, useWorkflowVersions } from "@/lib/workflow-queries";

export async function downloadWorkflow(workspaceId: string, workflowId: string, name: string) {
  const file = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workflow"}.omnidesk.json`;
  try {
    await downloadFile(
      `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/export`,
      file,
    );
  } catch (error) {
    toast.error(errorMessage(error));
  }
}

const SAMPLE_INPUT: Record<TriggerKind, string> = {
  manual: "{}",
  schedule: "{}",
  webhook: '{\n  "body": { "example": true }\n}',
};

export function TestRunDialog({
  open,
  onOpenChange,
  workflowId,
  triggerKind,
  needsSave,
  onBeforeRun,
  onStarted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workflowId: string;
  triggerKind: TriggerKind;
  needsSave: boolean;
  onBeforeRun: () => Promise<boolean>;
  onStarted: (runId: string) => void;
}) {
  const { workspaceId } = useWorkspaceContext();
  const start = useStartWorkflowRun(workspaceId);
  const [text, setText] = useState(SAMPLE_INPUT[triggerKind]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    let input: unknown = undefined;
    if (text.trim()) {
      try {
        input = JSON.parse(text);
      } catch {
        setParseError("The input isn't valid JSON.");
        return;
      }
    }
    setParseError(null);
    setSaving(true);
    const ok = await onBeforeRun();
    setSaving(false);
    if (!ok) return;
    start.mutate(
      { workflowId, input },
      {
        onSuccess: (run) => {
          toast.success("Run started");
          onOpenChange(false);
          onStarted(run.id);
        },
        onError: (error) =>
          toast.error(
            isApiError(error) && error.code === "workflow_invalid"
              ? "Fix the highlighted problems before running"
              : errorMessage(error),
          ),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Test run</DialogTitle>
          <DialogDescription>
            Runs the saved workflow now, even while it&apos;s turned off. Actions really happen, and the ones that need approval
            wait for you in the run view.
          </DialogDescription>
        </DialogHeader>
        <Field data-invalid={parseError ? true : undefined}>
          <FieldLabel htmlFor="wf-test-input">Trigger input (JSON, optional)</FieldLabel>
          <Textarea id="wf-test-input" rows={6} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
          <FieldDescription>
            Available to steps as <code>{"{{trigger…}}"}</code>.
            {triggerKind === "webhook" && " A real webhook call puts its JSON under body."}
          </FieldDescription>
          {parseError && <FieldError>{parseError}</FieldError>}
        </Field>
        {needsSave && <p className="text-xs text-muted-foreground">Your unsaved changes are saved first.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={start.isPending || saving}>
            {start.isPending || saving ? <Spinner /> : <Play />} {needsSave ? "Save and run" : "Run now"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function VersionsSheet({
  open,
  onOpenChange,
  workflowId,
  currentVersion,
  dirty,
  onRestored,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workflowId: string;
  currentVersion: number;
  dirty: boolean;
  onRestored: (detail: WorkflowDetail) => void;
}) {
  const { workspaceId } = useWorkspaceContext();
  const versions = useWorkflowVersions(workspaceId, workflowId, open);
  const restore = useRestoreWorkflowVersion(workspaceId);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-md">
        <SheetHeader className="border-b">
          <SheetTitle>Versions</SheetTitle>
          <SheetDescription>
            Every save keeps a version. Restoring copies an older version into a new one; runs keep the version they started
            with.
          </SheetDescription>
        </SheetHeader>
        <div className="p-4">
          {versions.isPending ? (
            <Skeleton className="h-40 w-full" />
          ) : versions.isError ? (
            <ErrorState error={versions.error} onRetry={() => versions.refetch()} compact />
          ) : versions.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">No versions yet.</p>
          ) : (
            <ul className="space-y-2">
              {versions.data.map((v) => (
                <li key={v.version} className="flex items-center gap-3 rounded-md border p-3">
                  <History className="size-4 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      Version {v.version}
                      {v.version === currentVersion && <Pill tone="success">Current</Pill>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <RelativeTime value={v.created_at} />
                      {v.created_by?.full_name ? ` · ${v.created_by.full_name}` : ""} · {v.node_count} step
                      {v.node_count === 1 ? "" : "s"}
                    </p>
                  </div>
                  {v.version !== currentVersion && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={restore.isPending}
                      onClick={() => {
                        if (dirty && !window.confirm("Restoring discards your unsaved changes. Continue?")) return;
                        restore.mutate(
                          { workflowId, version: v.version },
                          {
                            onSuccess: (detail) => {
                              toast.success(`Restored version ${v.version} as version ${detail.version}`);
                              onRestored(detail);
                              onOpenChange(false);
                            },
                            onError: (error) => toast.error(errorMessage(error)),
                          },
                        );
                      }}
                    >
                      <RotateCcw /> Restore
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
