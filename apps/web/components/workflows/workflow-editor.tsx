"use client";

import "@xyflow/react/dist/style.css";
import "./flow.css";

import {
  Background,
  type Connection,
  Controls,
  type Edge,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type EdgeChangeset,
  type NodeChangeset,
} from "@xyflow/react";
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  History,
  Link2,
  Loader2,
  Play,
  Plus,
  Save,
  Trash2,
  Unlink,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ErrorState } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isApiError } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import type { WorkflowDetail, WorkflowGraph, WorkflowIssue, WorkflowNode, WorkflowNodeType, WorkflowStepStatus } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import {
  blankGraph,
  cleanGraph,
  createsCycle,
  displayLabel,
  newEdgeId,
  newNodeId,
  NODE_TYPES,
  outputHints,
  PALETTE,
  RUN_HINTS,
  triggerHints,
  triggerKind,
  upstreamNodes,
} from "@/lib/workflow-graph";
import {
  useRotateWebhook,
  useUpdateWorkflow,
  useWorkflow,
  useWorkflowRun,
  useWorkflowToolOptions,
} from "@/lib/workflow-queries";
import { FLOW_NODE_TYPES, type FlowNode } from "./flow-node";
import { NodeConfigPanel } from "./node-config-panel";
import { RunsPanel } from "./runs-panel";
import { VariablesContext, type VariableGroup } from "./template-input";
import { downloadWorkflow, TestRunDialog, VersionsSheet } from "./workflow-dialogs";

const DRAG_TYPE = "application/x-omnidesk-node";

/** Issues from a `422 workflow_invalid` (or any error carrying them). */
export function issuesFromError(error: unknown): WorkflowIssue[] {
  if (!isApiError(error)) return [];
  return (error.errors as unknown[])
    .map((item) => {
      const e = item as Record<string, unknown>;
      const message = typeof e.message === "string" ? e.message : typeof e.msg === "string" ? e.msg : null;
      if (!message) return null;
      return {
        node_id: typeof e.node_id === "string" ? e.node_id : null,
        field: typeof e.field === "string" ? e.field : null,
        message,
      } satisfies WorkflowIssue;
    })
    .filter((x): x is WorkflowIssue => x !== null);
}

function toFlow(graph: WorkflowGraph): { nodes: FlowNode[]; edges: Edge[] } {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      type: "wf",
      position: n.position ?? { x: 0, y: 0 },
      data: { node: n },
      deletable: n.type !== "trigger",
    })),
    edges: graph.edges.map((e) => flowEdge(e.source, e.target, e.source_handle ?? null, e.id)),
  };
}

function flowEdge(source: string, target: string, handle: string | null, id?: string): Edge {
  return {
    id: id ?? newEdgeId(source, target, handle),
    source,
    target,
    sourceHandle: handle,
    label: handle ?? undefined,
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    style: handle === "true" ? { stroke: "var(--success)" } : handle === "false" ? { stroke: "var(--danger)" } : undefined,
  };
}

function toGraph(nodes: FlowNode[], edges: Edge[]): WorkflowGraph {
  return cleanGraph({
    nodes: nodes.map((n) => ({ ...n.data.node, position: n.position })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      source_handle: (e.sourceHandle as "true" | "false" | null | undefined) ?? null,
    })),
  });
}

export function WorkflowEditor() {
  const params = useParams<{ workflowId: string }>();
  const { workspaceId } = useWorkspaceContext();
  const workflow = useWorkflow(workspaceId, params.workflowId);

  if (workflow.isPending) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-[60dvh] w-full" />
      </div>
    );
  }
  if (workflow.isError) return <ErrorState error={workflow.error} onRetry={() => workflow.refetch()} />;
  return (
    <ReactFlowProvider>
      <EditorBody key={workflow.data.id} saved={workflow.data} />
    </ReactFlowProvider>
  );
}

function EditorBody({ saved }: { saved: WorkflowDetail }) {
  const { workspaceId } = useWorkspaceContext();
  const router = useRouter();
  const flow = useReactFlow();
  const initial = useMemo(() => toFlow(saved.graph?.nodes?.length ? saved.graph : blankGraph()), [saved.graph]);
  const [nodes, setNodes] = useState<FlowNode[]>(initial.nodes);
  const [edges, setEdges] = useState<Edge[]>(initial.edges);
  const [name, setName] = useState(saved.name);
  const [baseline, setBaseline] = useState(() => JSON.stringify({ g: toGraph(initial.nodes, initial.edges), n: saved.name }));
  const [selectedId, setSelectedId] = useState<string | null>("trigger");
  const [panelTab, setPanelTab] = useState("step");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [serverIssues, setServerIssues] = useState<WorkflowIssue[]>(saved.issues ?? []);
  const [testOpen, setTestOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);

  const update = useUpdateWorkflow(workspaceId);
  const rotate = useRotateWebhook(workspaceId);
  const toolOptions = useWorkflowToolOptions(workspaceId);
  const run = useWorkflowRun(workspaceId, selectedRunId);

  const graph = useMemo(() => toGraph(nodes, edges), [nodes, edges]);
  const dirty = JSON.stringify({ g: graph, n: name }) !== baseline;

  // Re-sync when the server copy changes (save, restore, rotate) and there are no local edits.
  // (Adjusting state during render is React's recommended alternative to a syncing effect.)
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setServerIssues(saved.issues ?? []);
    if (!dirty) {
      const next = toFlow(saved.graph);
      setNodes(next.nodes);
      setEdges(next.edges);
      setName(saved.name);
      setBaseline(JSON.stringify({ g: toGraph(next.nodes, next.edges), n: saved.name }));
    }
  }

  // Unsaved-changes guard for reloads / closing the tab.
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const toolTitles = useMemo(() => new Map((toolOptions.data ?? []).map((o) => [o.key, `${o.app} · ${o.title}`])), [toolOptions.data]);
  const issuesByNode = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const issue of serverIssues) {
      if (!issue.node_id) continue;
      map.set(issue.node_id, [...(map.get(issue.node_id) ?? []), issue.message]);
    }
    return map;
  }, [serverIssues]);
  const runStatus = useMemo(() => {
    const map = new Map<string, WorkflowStepStatus>();
    for (const step of run.data?.steps ?? []) map.set(step.node_id, step.status);
    return map;
  }, [run.data]);

  const displayNodes = useMemo(
    () =>
      nodes.map((n) => {
        const node = n.data.node;
        const subtitle =
          node.type === "tool"
            ? toolTitles.get(String(node.config.tool_key ?? "")) ?? (node.config.tool_key ? String(node.config.tool_key) : "Choose an action")
            : node.type === "trigger"
              ? undefined
              : undefined;
        return {
          ...n,
          selected: n.id === selectedId,
          data: { ...n.data, subtitle, issues: issuesByNode.get(n.id), status: selectedRunId ? runStatus.get(n.id) : undefined },
        };
      }),
    [nodes, selectedId, toolTitles, issuesByNode, runStatus, selectedRunId],
  );

  const onNodesChange = useCallback((changes: NodeChangeset<FlowNode>) => {
    for (const change of changes) {
      if (change.type === "select" && change.selected) setSelectedId(change.id);
      if (change.type === "remove") setSelectedId((current) => (current === change.id ? null : current));
    }
    setNodes((current) => changes.applyTo(current));
    const removed = changes.toArray().filter((c) => c.type === "remove").map((c) => c.id);
    if (removed.length) setEdges((current) => current.filter((e) => !removed.includes(e.source) && !removed.includes(e.target)));
  }, []);

  const onEdgesChange = useCallback((changes: EdgeChangeset<Edge>) => setEdges((current) => changes.applyTo(current)), []);

  const canConnect = useCallback(
    (source: string, target: string, handle: string | null, list: Edge[]) => {
      const targetNode = nodes.find((n) => n.id === target);
      const sourceNode = nodes.find((n) => n.id === source);
      if (!targetNode || !sourceNode || targetNode.data.node.type === "trigger") return false;
      if (sourceNode.data.node.type === "condition" && handle !== "true" && handle !== "false") return false;
      if (list.some((e) => e.source === source && e.target === target && (e.sourceHandle ?? null) === handle)) return false;
      return !createsCycle(list, source, target);
    },
    [nodes],
  );

  const connect = useCallback(
    (source: string, target: string, handle: string | null) => {
      setEdges((current) => {
        if (!canConnect(source, target, handle, current)) {
          toast.error("That connection isn't allowed (it would create a loop, duplicate a link, or point at the trigger).");
          return current;
        }
        return [...current, flowEdge(source, target, handle)];
      });
    },
    [canConnect],
  );

  const onConnect = useCallback(
    (c: Connection) => connect(c.source, c.target, (c.sourceHandle as string | null) ?? null),
    [connect],
  );

  const updateNode = useCallback((next: WorkflowNode) => {
    setNodes((current) => current.map((n) => (n.id === next.id ? { ...n, data: { ...n.data, node: next } } : n)));
  }, []);

  const removeNode = useCallback((id: string) => {
    if (id === "trigger") return;
    setNodes((current) => current.filter((n) => n.id !== id));
    setEdges((current) => current.filter((e) => e.source !== id && e.target !== id));
    setSelectedId("trigger");
  }, []);

  const addNode = useCallback(
    (type: WorkflowNodeType, position?: { x: number; y: number }) => {
      const id = newNodeId(type, nodes.map((n) => n.id));
      const anchor = nodes.find((n) => n.id === selectedId) ?? nodes.reduce<FlowNode | undefined>((a, b) => (!a || b.position.y > a.position.y ? b : a), undefined);
      const pos = position ?? { x: anchor?.position.x ?? 0, y: (anchor?.position.y ?? 0) + 150 };
      const node: WorkflowNode = { id, type, position: pos, label: "", config: NODE_TYPES[type].defaultConfig() };
      setNodes((current) => [...current, { id, type: "wf", position: pos, data: { node }, deletable: true }]);
      // Clicking the palette with a step selected chains the new step after it (not for drops or conditions).
      // (A brand-new node has no edges yet, so this link can't create a loop or a duplicate.)
      if (!position && anchor && anchor.data.node.type !== "condition") {
        setEdges((current) => [...current, flowEdge(anchor.id, id, null)]);
      }
      setSelectedId(id);
      setPanelTab("step");
    },
    [nodes, selectedId],
  );

  const onDrop = (event: DragEvent) => {
    const type = event.dataTransfer.getData(DRAG_TYPE) as WorkflowNodeType;
    if (!type || !NODE_TYPES[type]) return;
    event.preventDefault();
    addNode(type, flow.screenToFlowPosition({ x: event.clientX - 120, y: event.clientY - 30 }));
  };

  const save = (extra: { enabled?: boolean } = {}) =>
    new Promise<WorkflowDetail | null>((resolve) => {
      update.mutate(
        { workflowId: saved.id, body: { name: name.trim() || saved.name, graph, ...extra } },
        {
          onSuccess: (detail) => {
            setBaseline(JSON.stringify({ g: graph, n: name.trim() || saved.name }));
            setServerIssues(detail.issues ?? []);
            if (extra.enabled !== undefined) toast.success(detail.enabled ? "Workflow turned on" : "Workflow turned off");
            else toast.success(`Saved · version ${detail.version}`);
            resolve(detail);
          },
          onError: (error) => {
            const issues = issuesFromError(error);
            if (issues.length) setServerIssues(issues);
            toast.error(isApiError(error) && error.code === "workflow_invalid"
              ? `Fix ${issues.length || "the"} problem${issues.length === 1 ? "" : "s"} first`
              : errorMessage(error));
            resolve(null);
          },
        },
      );
    });

  const toggleEnabled = (enabled: boolean) => {
    if (dirty) void save({ enabled });
    else
      update.mutate(
        { workflowId: saved.id, body: { enabled } },
        {
          onSuccess: (detail) => {
            setServerIssues(detail.issues ?? []);
            toast.success(detail.enabled ? "Workflow turned on" : "Workflow turned off");
          },
          onError: (error) => {
            const issues = issuesFromError(error);
            if (issues.length) setServerIssues(issues);
            toast.error(isApiError(error) && error.code === "workflow_invalid" ? "Fix the problems before turning it on" : errorMessage(error));
          },
        },
      );
  };

  const selected = nodes.find((n) => n.id === selectedId)?.data.node ?? null;
  const kind = triggerKind(nodes.find((n) => n.id === "trigger")?.data.node.config);
  const variables = useMemo<VariableGroup[]>(() => {
    if (!selected) return [];
    const groups: VariableGroup[] = [{ label: "Trigger", paths: triggerHints(kind) }];
    for (const up of upstreamNodes(graph, selected.id)) groups.push({ label: `${displayLabel(up)} (${up.id})`, paths: outputHints(up) });
    groups.push({ label: "Run", paths: RUN_HINTS });
    return groups;
  }, [selected, graph, kind]);
  const generalIssues = serverIssues.filter((i) => !i.node_id);

  return (
    <div className="flex h-[calc(100dvh-8.5rem)] min-h-[560px] flex-col gap-3">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="icon-sm" asChild>
          <Link
            href={`/w/${workspaceId}/workflows`}
            aria-label="Back to workflows"
            onClick={(e) => {
              if (dirty && !window.confirm("Leave without saving your changes?")) e.preventDefault();
            }}
          >
            <ArrowLeft />
          </Link>
        </Button>
        <Input
          aria-label="Workflow name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          className="h-8 w-full max-w-xs font-medium sm:w-64"
        />
        <Pill>v{saved.version}</Pill>
        {dirty ? <Pill tone="warning">Unsaved changes</Pill> : serverIssues.length > 0 ? (
          <Pill tone="danger" icon={AlertTriangle}>{serverIssues.length} problem{serverIssues.length === 1 ? "" : "s"}</Pill>
        ) : (
          <Pill tone="success">Valid</Pill>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label htmlFor="wf-enabled" className="flex items-center gap-2 text-sm">
            <Switch id="wf-enabled" checked={saved.enabled} disabled={update.isPending} onCheckedChange={toggleEnabled} />
            {saved.enabled ? "On" : "Off"}
          </label>
          <Button variant="ghost" size="sm" onClick={() => setVersionsOpen(true)}>
            <History /> Versions
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void downloadWorkflow(workspaceId, saved.id, saved.name)}>
            <Download /> Export
          </Button>
          <Button variant="outline" size="sm" onClick={() => setTestOpen(true)} disabled={update.isPending}>
            <Play /> Test run
          </Button>
          <Button size="sm" onClick={() => void save()} disabled={!dirty || update.isPending}>
            {update.isPending ? <Loader2 className="animate-spin" /> : <Save />} Save
          </Button>
        </div>
      </div>

      {saved.last_error && (
        <div role="status" className="flex gap-2 rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <span>{saved.last_error}</span>
        </div>
      )}

      {generalIssues.length > 0 && (
        <div role="alert" className="flex gap-2 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
          <ul className="space-y-0.5">
            {generalIssues.map((i) => (
              <li key={i.message}>{i.message}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[11rem_minmax(0,1fr)_22rem]">
        {/* Palette */}
        <nav aria-label="Add a step" className="hidden min-h-0 overflow-y-auto rounded-lg border bg-card p-2 lg:block">
          <p className="px-1 pb-2 text-xs font-medium text-muted-foreground">Add a step</p>
          <ul className="space-y-1">
            {PALETTE.map((type) => {
              const info = NODE_TYPES[type];
              return (
                <li key={type}>
                  <button
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_TYPE, type);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onClick={() => addNode(type)}
                    title={info.blurb}
                    className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <span className={cn("flex size-6 shrink-0 items-center justify-center rounded", info.tint)}>
                      <info.icon className="size-3.5" aria-hidden />
                    </span>
                    {info.label}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="px-1 pt-3 text-[11px] text-muted-foreground">Click to add after the selected step, or drag onto the canvas.</p>
        </nav>

        {/* Canvas */}
        <div className="flex min-h-[360px] flex-col gap-2">
          <div className="lg:hidden">
            <Select onValueChange={(v) => addNode(v as WorkflowNodeType)} value="">
              <SelectTrigger aria-label="Add a step" className="w-full">
                <Plus className="size-4" /> <SelectValue placeholder="Add a step…" />
              </SelectTrigger>
              <SelectContent>
                {PALETTE.map((type) => (
                  <SelectItem key={type} value={type}>
                    {NODE_TYPES[type].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div
            ref={wrapper}
            className="od-flow min-h-0 flex-1 overflow-hidden rounded-lg border"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(DRAG_TYPE)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
              }
            }}
            onDrop={onDrop}
            data-testid="workflow-canvas"
          >
            <ReactFlow<FlowNode>
              nodes={displayNodes}
              edges={edges}
              nodeTypes={FLOW_NODE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              isValidConnection={(c) => canConnect(c.source, c.target, (c.sourceHandle as string | null) ?? null, edges)}
              onNodeClick={(_, node) => {
                setSelectedId(node.id);
                setPanelTab("step");
              }}
              deleteKeyCode={["Backspace", "Delete"]}
              fitView
              fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
              minZoom={0.25}
              proOptions={{ hideAttribution: true }}
              ariaLabelConfig={{ "node.a11yDescription.default": "Press Enter to select this step and edit it in the side panel." }}
            >
              <Background gap={20} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable style={{ width: 150, height: 100 }} className="hidden 2xl:block" />
            </ReactFlow>
          </div>
        </div>

        {/* Side panel */}
        <aside aria-label="Workflow side panel" className="flex min-h-0 flex-col rounded-lg border bg-card">
          <Tabs value={panelTab} onValueChange={setPanelTab} className="flex min-h-0 flex-1 flex-col gap-0">
            <TabsList className="m-2 grid w-auto grid-cols-2">
              <TabsTrigger value="step">Step</TabsTrigger>
              <TabsTrigger value="runs">Runs</TabsTrigger>
            </TabsList>
            <TabsContent value="step" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
              {selected ? (
                <VariablesContext.Provider value={variables}>
                  <NodeConfigPanel
                    key={selected.id}
                    node={selected}
                    onChange={updateNode}
                    onDelete={() => removeNode(selected.id)}
                    issues={serverIssues.filter((i) => i.node_id === selected.id)}
                    workspaceId={workspaceId}
                    toolOptions={toolOptions.data}
                    toolOptionsLoading={toolOptions.isPending}
                    webhookUrl={saved.webhook_url}
                    savedTriggerKind={saved.trigger_kind}
                    onRotateWebhook={() =>
                      rotate.mutate(saved.id, {
                        onSuccess: () => toast.success("New webhook URL created. The old one no longer works."),
                        onError: (error) => toast.error(errorMessage(error)),
                      })
                    }
                    rotating={rotate.isPending}
                  />
                  <ConnectionsEditor
                    node={selected}
                    nodes={nodes}
                    edges={edges}
                    onConnect={connect}
                    onDisconnect={(edgeId) => setEdges((current) => current.filter((e) => e.id !== edgeId))}
                  />
                </VariablesContext.Provider>
              ) : (
                <p className="p-3 text-sm text-muted-foreground">Select a step on the canvas to edit it.</p>
              )}
            </TabsContent>
            <TabsContent value="runs" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
              <RunsPanel
                workflowId={saved.id}
                selectedRunId={selectedRunId}
                onSelect={setSelectedRunId}
                run={run.data}
                runVersion={saved.version}
              />
            </TabsContent>
          </Tabs>
        </aside>
      </div>

      <TestRunDialog
        open={testOpen}
        onOpenChange={setTestOpen}
        workflowId={saved.id}
        triggerKind={kind}
        needsSave={dirty}
        onBeforeRun={async () => (dirty ? (await save()) !== null : true)}
        onStarted={(runId) => {
          setSelectedRunId(runId);
          setPanelTab("runs");
        }}
      />
      <VersionsSheet
        open={versionsOpen}
        onOpenChange={setVersionsOpen}
        workflowId={saved.id}
        currentVersion={saved.version}
        dirty={dirty}
        onRestored={(detail) => {
          const next = toFlow(detail.graph);
          setNodes(next.nodes);
          setEdges(next.edges);
          setBaseline(JSON.stringify({ g: toGraph(next.nodes, next.edges), n: name }));
          setSelectedId("trigger");
          router.refresh();
        }}
      />
    </div>
  );
}

/** Keyboard-accessible alternative to dragging connections on the canvas. */
function ConnectionsEditor({
  node,
  nodes,
  edges,
  onConnect,
  onDisconnect,
}: {
  node: WorkflowNode;
  nodes: FlowNode[];
  edges: Edge[];
  onConnect: (source: string, target: string, handle: string | null) => void;
  onDisconnect: (edgeId: string) => void;
}) {
  const [handle, setHandle] = useState<"true" | "false">("true");
  const outgoing = edges.filter((e) => e.source === node.id);
  const candidates = nodes.filter(
    (n) => n.id !== node.id && n.data.node.type !== "trigger" && !createsCycle(edges, node.id, n.id),
  );
  const isCondition = node.type === "condition";
  return (
    <section aria-label="Next steps" className="mt-5 space-y-2 border-t pt-4">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Then go to</h3>
      {outgoing.length === 0 && <p className="text-xs text-muted-foreground">Nothing yet. This is a final step.</p>}
      <ul className="space-y-1">
        {outgoing.map((e) => {
          const target = nodes.find((n) => n.id === e.target);
          return (
            <li key={e.id} className="flex items-center gap-2 text-sm">
              <Link2 className="size-3.5 text-muted-foreground" aria-hidden />
              {e.sourceHandle && <Pill tone={e.sourceHandle === "true" ? "success" : "danger"}>{e.sourceHandle}</Pill>}
              <span className="min-w-0 flex-1 truncate">{target ? displayLabel(target.data.node) : e.target}</span>
              <Button type="button" variant="ghost" size="icon-xs" aria-label={`Disconnect from ${e.target}`} onClick={() => onDisconnect(e.id)}>
                <Unlink />
              </Button>
            </li>
          );
        })}
      </ul>
      {candidates.length > 0 && (
        <div className="flex gap-1.5">
          {isCondition && (
            <Select value={handle} onValueChange={(v) => setHandle(v as "true" | "false")}>
              <SelectTrigger aria-label="Branch" className="w-24">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="true">if true</SelectItem>
                <SelectItem value="false">if false</SelectItem>
              </SelectContent>
            </Select>
          )}
          <Select value="" onValueChange={(target) => onConnect(node.id, target, isCondition ? handle : null)}>
            <SelectTrigger aria-label="Connect to step" className="min-w-0 flex-1">
              <SelectValue placeholder="Connect to…" />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((n) => (
                <SelectItem key={n.id} value={n.id}>
                  {displayLabel(n.data.node)} ({n.id})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {node.type !== "trigger" && (
        <p className="pt-1 text-[11px] text-muted-foreground">
          <Trash2 className="mr-1 inline size-3" aria-hidden />
          Tip: select a step or link and press Delete to remove it.
        </p>
      )}
    </section>
  );
}
