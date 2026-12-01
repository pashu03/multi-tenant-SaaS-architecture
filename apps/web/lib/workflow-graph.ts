import {
  Bell,
  Braces,
  Clock,
  type LucideIcon,
  Filter,
  GitBranch,
  Globe,
  Hand,
  LogOut,
  PlayCircle,
  Sparkles,
  Wrench,
} from "lucide-react";
import type {
  ConditionOperator,
  TriggerKind,
  WorkflowEdge,
  WorkflowGraph,
  WorkflowNode,
  WorkflowNodeType,
  WorkflowRunStatus,
  WorkflowSchedule,
  WorkflowStepStatus,
} from "@/lib/api/types";

/* Pure helpers for the workflow editor (docs/WORKFLOWS.md). No React here. */

export interface NodeTypeInfo {
  type: WorkflowNodeType;
  label: string;
  /** What it does, shown in the palette. */
  blurb: string;
  icon: LucideIcon;
  /** Tailwind classes for the icon tile. */
  tint: string;
  defaultConfig: () => Record<string, unknown>;
  /** Outgoing handles: condition nodes branch true/false. */
  handles: ("true" | "false" | null)[];
}

export const NODE_TYPES: Record<WorkflowNodeType, NodeTypeInfo> = {
  trigger: {
    type: "trigger",
    label: "Trigger",
    blurb: "Starts the workflow: manually, on a schedule or from a webhook.",
    icon: PlayCircle,
    tint: "bg-primary/12 text-primary",
    defaultConfig: () => ({ kind: "manual" }),
    handles: [null],
  },
  tool: {
    type: "tool",
    label: "Action",
    blurb: "Run an action in a connected app or an MCP tool.",
    icon: Wrench,
    tint: "bg-chart-2/15 text-chart-2",
    defaultConfig: () => ({ tool_key: "", arguments: {}, require_approval: false }),
    handles: [null],
  },
  ai: {
    type: "ai",
    label: "AI",
    blurb: "Ask the AI model to summarise, write or extract something.",
    icon: Sparkles,
    tint: "bg-brand/12 text-brand",
    defaultConfig: () => ({ prompt: "", system: "", output: "text" }),
    handles: [null],
  },
  condition: {
    type: "condition",
    label: "Condition",
    blurb: "Branch into a true and a false path.",
    icon: GitBranch,
    tint: "bg-warning/12 text-warning",
    defaultConfig: () => ({ left: "", operator: "equals", right: "" }),
    handles: ["true", "false"],
  },
  filter: {
    type: "filter",
    label: "Filter",
    blurb: "Continue only when a check passes; otherwise stop quietly.",
    icon: Filter,
    tint: "bg-warning/12 text-warning",
    defaultConfig: () => ({ left: "", operator: "is_not_empty", right: "" }),
    handles: [null],
  },
  transform: {
    type: "transform",
    label: "Transform",
    blurb: "Shape data into named fields for later steps.",
    icon: Braces,
    tint: "bg-info/12 text-info",
    defaultConfig: () => ({ fields: [{ key: "", value: "" }] }),
    handles: [null],
  },
  http: {
    type: "http",
    label: "HTTP request",
    blurb: "Call any HTTPS API (outbound requests are safety-checked).",
    icon: Globe,
    tint: "bg-info/12 text-info",
    defaultConfig: () => ({ method: "GET", url: "", headers: {}, body: "", timeout_seconds: 20, fail_on_error: true }),
    handles: [null],
  },
  delay: {
    type: "delay",
    label: "Delay",
    blurb: "Wait before continuing.",
    icon: Clock,
    tint: "bg-muted text-muted-foreground",
    defaultConfig: () => ({ seconds: 300 }),
    handles: [null],
  },
  approval: {
    type: "approval",
    label: "Approval",
    blurb: "Pause until you approve or reject in the run view.",
    icon: Hand,
    tint: "bg-warning/12 text-warning",
    defaultConfig: () => ({ message: "" }),
    handles: [null],
  },
  notify: {
    type: "notify",
    label: "Notify",
    blurb: "Email yourself a message.",
    icon: Bell,
    tint: "bg-success/12 text-success",
    defaultConfig: () => ({ subject: "", body: "" }),
    handles: [null],
  },
  output: {
    type: "output",
    label: "Output",
    blurb: "Set the run's final result.",
    icon: LogOut,
    tint: "bg-success/12 text-success",
    defaultConfig: () => ({ value: "" }),
    handles: [null],
  },
};

/** Order shown in the palette. */
export const PALETTE: WorkflowNodeType[] = [
  "tool",
  "ai",
  "condition",
  "filter",
  "transform",
  "http",
  "delay",
  "approval",
  "notify",
  "output",
];

export const OPERATORS: { value: ConditionOperator; label: string; unary?: boolean }[] = [
  { value: "equals", label: "equals" },
  { value: "not_equals", label: "does not equal" },
  { value: "contains", label: "contains" },
  { value: "not_contains", label: "does not contain" },
  { value: "greater_than", label: "is greater than" },
  { value: "less_than", label: "is less than" },
  { value: "is_empty", label: "is empty", unary: true },
  { value: "is_not_empty", label: "is not empty", unary: true },
  { value: "is_true", label: "is true", unary: true },
  { value: "is_false", label: "is false", unary: true },
];

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export const NODE_ID_RE = /^[a-z][a-z0-9_]{0,39}$/;

/** A fresh, readable node id like `ai_2`, unique within the graph. */
export function newNodeId(type: WorkflowNodeType, existing: Iterable<string>): string {
  const taken = new Set(existing);
  const base = type === "tool" ? "action" : type;
  for (let n = 1; n < 1000; n++) {
    const id = `${base}_${n}`;
    if (!taken.has(id)) return id;
  }
  return `${base}_${Date.now() % 100000}`;
}

export function newEdgeId(source: string, target: string, handle: string | null) {
  return `e_${source}_${handle ?? "out"}_${target}`;
}

export function blankGraph(): WorkflowGraph {
  return {
    nodes: [{ id: "trigger", type: "trigger", position: { x: 0, y: 0 }, label: "", config: { kind: "manual" } }],
    edges: [],
  };
}

export function displayLabel(node: Pick<WorkflowNode, "type" | "label" | "config">): string {
  if (node.label?.trim()) return node.label.trim();
  if (node.type === "trigger") return triggerTitle(node.config);
  return NODE_TYPES[node.type]?.label ?? node.type;
}

export function triggerKind(config: Record<string, unknown> | undefined): TriggerKind {
  const kind = config?.kind;
  return kind === "schedule" || kind === "webhook" ? kind : "manual";
}

function triggerTitle(config: Record<string, unknown>) {
  const kind = triggerKind(config);
  if (kind === "schedule") return describeSchedule(config.schedule as WorkflowSchedule | undefined);
  if (kind === "webhook") return "When a webhook is called";
  return "When run manually";
}

export function describeSchedule(schedule: WorkflowSchedule | undefined): string {
  if (!schedule) return "On a schedule";
  if (schedule.mode === "interval") {
    const m = schedule.every_minutes;
    if (!m) return "Every … minutes";
    if (m % 1440 === 0) return m === 1440 ? "Every day" : `Every ${m / 1440} days`;
    if (m % 60 === 0) return m === 60 ? "Every hour" : `Every ${m / 60} hours`;
    return `Every ${m} minutes`;
  }
  const days = schedule.weekdays ?? [];
  const when =
    days.length === 0 || days.length === 7
      ? "Every day"
      : days.length === 5 && [0, 1, 2, 3, 4].every((d) => days.includes(d))
        ? "Every weekday"
        : `Every ${[...days].sort().map((d) => WEEKDAYS[d]).join(", ")}`;
  return `${when} at ${schedule.time || "--:--"}${schedule.timezone ? ` (${schedule.timezone})` : ""}`;
}

/** Nodes that can feed data into `nodeId` (ancestors), in a stable top-to-bottom order. */
export function upstreamNodes(graph: WorkflowGraph, nodeId: string): WorkflowNode[] {
  const parents = new Map<string, string[]>();
  for (const e of graph.edges) parents.set(e.target, [...(parents.get(e.target) ?? []), e.source]);
  const seen = new Set<string>();
  const stack = [...(parents.get(nodeId) ?? [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(parents.get(id) ?? []));
  }
  return graph.nodes
    .filter((n) => seen.has(n.id) && n.type !== "trigger")
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
}

/** Suggested template paths for a step's output (docs/WORKFLOWS.md node table). */
export function outputHints(node: WorkflowNode): string[] {
  const base = `steps.${node.id}`;
  switch (node.type) {
    case "tool":
      return [`${base}.data`, `${base}.text`];
    case "ai":
      return [`${base}.text`, `${base}.json`];
    case "condition":
    case "filter":
      return [`${base}.result`];
    case "transform": {
      const fields = (node.config.fields as { key?: string }[] | undefined) ?? [];
      const keys = fields.map((f) => f.key?.trim()).filter(Boolean) as string[];
      return keys.length ? keys.map((k) => `${base}.${k}`) : [base];
    }
    case "http":
      return [`${base}.status`, `${base}.body`];
    case "approval":
      return [`${base}.approved_by`];
    case "output":
      return [`${base}.value`];
    default:
      return [base];
  }
}

export function triggerHints(kind: TriggerKind): string[] {
  if (kind === "webhook") return ["trigger.body", "trigger.query", "trigger.headers"];
  if (kind === "schedule") return ["trigger.scheduled_for"];
  return ["trigger"];
}

export const RUN_HINTS = ["run.id", "run.started_at", "now"];

/** Would adding source→target create a cycle? */
export function createsCycle(edges: Pick<WorkflowEdge, "source" | "target">[], source: string, target: string) {
  if (source === target) return true;
  const children = new Map<string, string[]>();
  for (const e of edges) children.set(e.source, [...(children.get(e.source) ?? []), e.target]);
  const stack = [target];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (id === source) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return false;
}

/** Strip client-only keys and normalise before PATCHing. */
export function cleanGraph(graph: WorkflowGraph): WorkflowGraph {
  return {
    nodes: graph.nodes.map((n) => {
      const node: WorkflowNode = {
        id: n.id,
        type: n.type,
        position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
        label: n.label ?? "",
        config: n.config ?? {},
      };
      if (n.type !== "trigger" && n.retry && (n.retry.max_attempts ?? 1) > 1) node.retry = n.retry;
      return node;
    }),
    edges: graph.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, source_handle: e.source_handle ?? null })),
  };
}

export function graphsEqual(a: WorkflowGraph | undefined, b: WorkflowGraph | undefined) {
  if (!a || !b) return a === b;
  return JSON.stringify(cleanGraph(a)) === JSON.stringify(cleanGraph(b));
}

export type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "brand";

export const RUN_STATUS: Record<WorkflowRunStatus, { label: string; tone: Tone }> = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "info" },
  waiting: { label: "Waiting", tone: "warning" },
  succeeded: { label: "Succeeded", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export const STEP_STATUS: Record<WorkflowStepStatus, { label: string; tone: Tone }> = {
  running: { label: "Running", tone: "info" },
  waiting: { label: "Waiting", tone: "warning" },
  succeeded: { label: "Succeeded", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  skipped: { label: "Skipped", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

/** Delay helpers: seconds ⇄ amount + unit. */
export const DELAY_UNITS = [
  { value: "seconds", label: "seconds", factor: 1 },
  { value: "minutes", label: "minutes", factor: 60 },
  { value: "hours", label: "hours", factor: 3600 },
  { value: "days", label: "days", factor: 86400 },
] as const;

export type DelayUnit = (typeof DELAY_UNITS)[number]["value"];

export function splitDelay(seconds: number): { amount: number; unit: DelayUnit } {
  for (const unit of [...DELAY_UNITS].reverse()) {
    if (seconds >= unit.factor && seconds % unit.factor === 0) return { amount: seconds / unit.factor, unit: unit.value };
  }
  return { amount: seconds, unit: "seconds" };
}

export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function timezones(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone");
    if (list?.length) return list.includes("UTC") ? list : ["UTC", ...list];
  } catch {
    /* older engines */
  }
  return ["UTC", browserTimezone()];
}
