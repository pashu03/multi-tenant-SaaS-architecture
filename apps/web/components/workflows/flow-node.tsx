"use client";

import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { memo } from "react";
import type { WorkflowNode, WorkflowStepStatus } from "@/lib/api/types";
import { displayLabel, NODE_TYPES, STEP_STATUS } from "@/lib/workflow-graph";
import { cn } from "@/lib/utils";

export interface FlowNodeData extends Record<string, unknown> {
  node: WorkflowNode;
  /** Secondary line, e.g. the chosen action's title. */
  subtitle?: string;
  issues?: string[];
  status?: WorkflowStepStatus;
}

export type FlowNode = Node<FlowNodeData, "wf">;

const STATUS_RING: Record<WorkflowStepStatus, string> = {
  running: "ring-2 ring-info/60",
  waiting: "ring-2 ring-warning/70",
  succeeded: "ring-2 ring-success/60",
  failed: "ring-2 ring-danger/70",
  skipped: "opacity-60",
  cancelled: "opacity-60",
};

const STATUS_DOT: Record<WorkflowStepStatus, string> = {
  running: "bg-info",
  waiting: "bg-warning",
  succeeded: "bg-success",
  failed: "bg-danger",
  skipped: "bg-muted-foreground/50",
  cancelled: "bg-muted-foreground/50",
};

function FlowNodeView({ data, selected }: NodeProps<FlowNode>) {
  const { node, subtitle, issues, status } = data;
  const info = NODE_TYPES[node.type];
  const Icon = info?.icon;
  const hasIssues = (issues?.length ?? 0) > 0;
  const label = displayLabel(node);
  const statusText = status ? STEP_STATUS[status].label : null;

  return (
    <div
      className={cn(
        "w-60 rounded-lg border bg-card text-card-foreground shadow-xs transition-shadow",
        selected && "border-primary shadow-sm",
        hasIssues && "border-danger/60",
        status && STATUS_RING[status],
      )}
      aria-label={`${info?.label ?? node.type}: ${label}${statusText ? `, ${statusText}` : ""}${hasIssues ? ", has problems" : ""}`}
    >
      {node.type !== "trigger" && (
        <Handle type="target" position={Position.Top} aria-label={`Connect into ${label}`} />
      )}
      <div className="flex items-start gap-2.5 p-2.5">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-md", info?.tint)}>
          {Icon && <Icon className="size-4" aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
            {info?.label ?? node.type}
            <span className="font-mono normal-case tracking-normal opacity-70">{node.id}</span>
          </p>
          <p className="truncate text-sm font-medium" title={label}>
            {label}
          </p>
          {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        {status && (
          <span className="mt-1 flex items-center" title={statusText ?? undefined}>
            {status === "running" ? (
              <Loader2 className="size-3.5 animate-spin text-info" aria-hidden />
            ) : (
              <span className={cn("size-2.5 rounded-full", STATUS_DOT[status])} aria-hidden />
            )}
          </span>
        )}
      </div>
      {hasIssues && (
        <p className="flex items-start gap-1 border-t border-danger/30 bg-danger/5 px-2.5 py-1.5 text-[11px] text-danger">
          <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden />
          <span className="line-clamp-2">{issues![0]}</span>
        </p>
      )}
      {node.type === "condition" ? (
        <>
          <Handle type="source" position={Position.Bottom} id="true" style={{ left: "30%" }} aria-label="True branch" />
          <Handle type="source" position={Position.Bottom} id="false" style={{ left: "70%" }} aria-label="False branch" />
          <div className="flex justify-around px-6 pb-1 text-[10px] font-medium">
            <span className="text-success">true</span>
            <span className="text-danger">false</span>
          </div>
        </>
      ) : (
        <Handle type="source" position={Position.Bottom} aria-label={`Connect from ${label}`} />
      )}
    </div>
  );
}

export const FlowNodeCard = memo(FlowNodeView);

export const FLOW_NODE_TYPES = { wf: FlowNodeCard };
