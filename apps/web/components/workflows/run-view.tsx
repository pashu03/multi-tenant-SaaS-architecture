"use client";

import "@xyflow/react/dist/style.css";
import "./flow.css";

import { Background, Controls, type Edge, MarkerType, ReactFlow, ReactFlowProvider } from "@xyflow/react";
import {
  ArrowLeft,
  Ban,
  Check,
  CheckCircle2,
  CircleDashed,
  Clock,
  Hand,
  Loader2,
  RotateCw,
  ShieldAlert,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { JsonView } from "@/components/common/json-view";
import { RelativeTime } from "@/components/common/relative-time";
import { ErrorState } from "@/components/common/states";
import { ExecutionStatusBadge, Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import type { WorkflowGraph, WorkflowRun, WorkflowRunDetail, WorkflowRunStatus, WorkflowStep } from "@/lib/api/types";
import { formatDateTime } from "@/lib/format";
import { displayLabel, NODE_TYPES, RUN_STATUS, STEP_STATUS } from "@/lib/workflow-graph";
import { isActiveRun, useWorkflowRun, useWorkflowRunActions } from "@/lib/workflow-queries";
import { FLOW_NODE_TYPES, type FlowNode } from "./flow-node";

const RUN_ICON: Record<WorkflowRunStatus, typeof Clock> = {
  queued: CircleDashed,
  running: Loader2,
  waiting: Clock,
  succeeded: CheckCircle2,
  failed: XCircle,
  cancelled: Ban,
};

export function RunStatusPill({ status }: { status: WorkflowRunStatus }) {
  const info = RUN_STATUS[status] ?? { label: status, tone: "neutral" as const };
  return (
    <Pill tone={info.tone} icon={RUN_ICON[status] ?? CircleDashed} spin={status === "running"}>
      {info.label}
    </Pill>
  );
}

const TRIGGER_LABEL: Record<string, string> = { manual: "Manual", schedule: "Schedule", webhook: "Webhook" };

export function triggerLabel(trigger: string) {
  return TRIGGER_LABEL[trigger] ?? trigger;
}

/** Output of action and HTTP steps comes from outside services: show it as untrusted data. */
function formatTime(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function untrusted(step: WorkflowStep) {
  return step.node_type === "tool" || step.node_type === "http";
}

export function StepCard({
  step,
  graph,
  runId,
  compact = false,
}: {
  step: WorkflowStep;
  graph: WorkflowGraph | undefined;
  runId: string;
  compact?: boolean;
}) {
  const { workspaceId } = useWorkspaceContext();
  const actions = useWorkflowRunActions(workspaceId, runId);
  const node = graph?.nodes.find((n) => n.id === step.node_id);
  const info = NODE_TYPES[step.node_type];
  const status = STEP_STATUS[step.status] ?? { label: step.status, tone: "neutral" as const };
  const busy =
    actions.approveStep.isPending || actions.rejectStep.isPending || actions.approveAction.isPending || actions.rejectAction.isPending;
  const onError = (error: unknown) => toast.error(errorMessage(error));
  const label = node ? displayLabel(node) : step.node_id;

  return (
    <li className="rounded-lg border bg-card" aria-label={`Step ${label}: ${status.label}`}>
      <div className="flex items-start gap-2.5 p-3">
        <span className={`flex size-7 shrink-0 items-center justify-center rounded-md ${info?.tint ?? "bg-muted"}`}>
          {info && <info.icon className="size-3.5" aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">
            <span className="font-mono">{step.node_id}</span>
            {step.attempt > 1 && <> · attempt {step.attempt}</>}
            {step.started_at && (
              <>
                {" · "}
                <RelativeTime value={step.started_at} />
              </>
            )}
          </p>
        </div>
        <Pill tone={status.tone} spin={step.status === "running"} icon={step.status === "running" ? Loader2 : undefined}>
          {status.label}
        </Pill>
      </div>

      {step.status === "waiting" && (
        <div className="space-y-2 border-t bg-warning/5 px-3 py-2.5">
          {step.waiting_for === "delay" && (
            <p className="flex items-center gap-1.5 text-sm">
              <Clock className="size-3.5 text-warning" aria-hidden />
              Waiting until {step.resume_at ? formatDateTime(step.resume_at) : "the delay ends"}
              {step.resume_at && (
                <span className="text-muted-foreground">
                  (<RelativeTime value={step.resume_at} />)
                </span>
              )}
            </p>
          )}
          {step.waiting_for === "retry" && (
            <p className="flex items-center gap-1.5 text-sm">
              <RotateCw className="size-3.5 text-warning" aria-hidden />
              Retrying {step.resume_at ? `at ${formatTime(step.resume_at)}` : "shortly"} (attempt {step.attempt})
            </p>
          )}
          {step.waiting_for === "approval" && (
            <>
              <p className="flex items-start gap-1.5 text-sm">
                <Hand className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                <span>
                  {typeof (step.input as { message?: unknown } | null)?.message === "string" &&
                  (step.input as { message: string }).message
                    ? (step.input as { message: string }).message
                    : "This workflow is waiting for your approval to continue."}
                </span>
              </p>
              <div className="flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => actions.approveStep.mutate(step.id, { onError, onSuccess: () => toast.success("Approved") })}>
                  <Check /> Approve
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => actions.rejectStep.mutate(step.id, { onError, onSuccess: () => toast.success("Rejected") })}>
                  <X /> Reject
                </Button>
              </div>
            </>
          )}
          {step.waiting_for === "action_approval" && (
            <>
              <p className="flex items-start gap-1.5 text-sm">
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                <span>
                  Waiting for approval to run <span className="font-medium">{step.execution?.tool_name ?? "this action"}</span>
                  {step.execution?.server_name ? ` (${step.execution.server_name})` : ""}.
                </span>
              </p>
              {step.execution?.arguments && <JsonView value={step.execution.arguments} label="Will run with" maxHeight="10rem" />}
              {step.execution && step.execution.status === "pending_approval" && (
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy}
                    onClick={() => actions.approveAction.mutate(step.execution!.id, { onError, onSuccess: () => toast.success("Action approved") })}>
                    <Check /> Approve action
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy}
                    onClick={() => actions.rejectAction.mutate(step.execution!.id, { onError, onSuccess: () => toast.success("Action rejected") })}>
                    <X /> Reject
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {step.error && (
        <p role="alert" className="border-t border-danger/20 bg-danger/5 px-3 py-2 text-sm text-danger">
          <span className="font-mono text-xs">{step.error.code}</span>: {step.error.message}
        </p>
      )}

      {!compact && (step.input != null || step.output != null) && (
        <details className="border-t px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground select-none">Input and output</summary>
          <div className="mt-2 space-y-2">
            {step.input != null && <JsonView value={step.input} label="Input" maxHeight="14rem" />}
            {step.output != null && (
              <JsonView value={step.output} label={untrusted(step) ? "Output · untrusted, from an external service" : "Output"} maxHeight="18rem" />
            )}
            {step.execution && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                Action log: <ExecutionStatusBadge status={step.execution.status} />
                <Link href={`/w/${workspaceId}/executions`} className="text-primary hover:underline">
                  Execution History
                </Link>
              </p>
            )}
          </div>
        </details>
      )}
    </li>
  );
}

export function RunHeaderActions({ run }: { run: WorkflowRun }) {
  const { workspaceId } = useWorkspaceContext();
  const actions = useWorkflowRunActions(workspaceId, run.id);
  if (!isActiveRun(run.status)) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={actions.cancel.isPending}
      onClick={() =>
        actions.cancel.mutate(undefined, {
          onSuccess: () => toast.success("Cancelling the run"),
          onError: (error) => toast.error(errorMessage(error)),
        })
      }
    >
      <Ban /> Cancel run
    </Button>
  );
}

export function RunSummary({ run }: { run: WorkflowRun }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
      <div>
        <dt className="text-xs text-muted-foreground">Trigger</dt>
        <dd>{triggerLabel(run.trigger)}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Version</dt>
        <dd>v{run.version}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Started</dt>
        <dd>{run.started_at ? <RelativeTime value={run.started_at} /> : "Not yet"}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Finished</dt>
        <dd>{run.finished_at ? <RelativeTime value={run.finished_at} /> : "—"}</dd>
      </div>
    </dl>
  );
}

function runFlow(detail: WorkflowRunDetail): { nodes: FlowNode[]; edges: Edge[] } {
  const latest = new Map<string, WorkflowStep>();
  for (const step of detail.steps) latest.set(step.node_id, step);
  return {
    nodes: detail.graph.nodes.map((n) => ({
      id: n.id,
      type: "wf",
      position: n.position,
      data: { node: n, status: latest.get(n.id)?.status },
      draggable: false,
      connectable: false,
      deletable: false,
    })),
    edges: detail.graph.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.source_handle,
      label: e.source_handle ?? undefined,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    })),
  };
}

function RunGraph({ detail }: { detail: WorkflowRunDetail }) {
  const { nodes, edges } = useMemo(() => runFlow(detail), [detail]);
  return (
    <div className="od-flow h-[420px] overflow-hidden rounded-lg border" aria-label="Run graph">
      <ReactFlowProvider>
        <ReactFlow<FlowNode>
          nodes={nodes}
          edges={edges}
          nodeTypes={FLOW_NODE_TYPES}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          fitView
          fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
          minZoom={0.25}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={20} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </ReactFlowProvider>
    </div>
  );
}

/** Full-page run view: graph with live statuses, step timeline, approvals and cancel. */
export function WorkflowRunPage() {
  const params = useParams<{ workflowId: string; runId: string }>();
  const { workspaceId } = useWorkspaceContext();
  const run = useWorkflowRun(workspaceId, params.runId);

  if (run.isPending) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-[420px] w-full" />
      </div>
    );
  }
  if (run.isError) return <ErrorState error={run.error} onRetry={() => run.refetch()} />;
  const detail = run.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <Link
            href={`/w/${workspaceId}/workflows/${detail.workflow_id}`}
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden /> {detail.workflow_name}
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            Run <RunStatusPill status={detail.status} />
          </h1>
          <p className="text-xs text-muted-foreground">
            Started <RelativeTime value={detail.created_at} />
            {isActiveRun(detail.status) && " · updating live"}
          </p>
        </div>
        <RunHeaderActions run={detail} />
      </div>

      <RunSummary run={detail} />

      {detail.error && (
        <div role="alert" className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm">
          <span className="font-medium text-danger">{detail.error.code}</span>: {detail.error.message}
          {detail.error.node_id && <span className="text-muted-foreground"> (step {detail.error.node_id})</span>}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <section aria-label="Run graph section" className="min-w-0 space-y-2">
          <h2 className="text-sm font-semibold">Graph</h2>
          <RunGraph detail={detail} />
          {detail.output != null && <JsonView value={detail.output} label="Result" />}
        </section>
        <section aria-label="Steps" className="min-w-0 space-y-2">
          <h2 className="text-sm font-semibold">Steps</h2>
          {detail.steps.length === 0 ? (
            <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
              {detail.status === "queued" ? "Waiting for the runner to pick this run up…" : "No steps ran."}
            </p>
          ) : (
            <ol className="space-y-2">
              {detail.steps.map((step) => (
                <StepCard key={step.id} step={step} graph={detail.graph} runId={detail.id} />
              ))}
            </ol>
          )}
          {detail.input != null && <JsonView value={detail.input} label="Trigger input" maxHeight="12rem" />}
        </section>
      </div>
    </div>
  );
}
