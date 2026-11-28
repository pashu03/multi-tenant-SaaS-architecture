"use client";

import { Eye, Search, ShieldAlert, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PERMISSION_REASONS, useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { DisabledReason } from "@/components/common/guard";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { AnnotationBadges, Pill, POLICY_LABELS, ReviewStateBadge } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import type { McpServer, McpTool, ToolPolicy } from "@/lib/api/types";
import { useServerTools, useUpdateTool } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { ReviewChangeDialog } from "./definition-diff";
import { ToolInspector } from "./tool-inspector";

type Filter = "all" | "enabled" | "disabled" | "review";

export function ToolsTab({ server, onDiscover, discovering }: { server: McpServer; onDiscover: () => void; discovering: boolean }) {
  const { workspaceId, can } = useWorkspaceContext();
  const tools = useServerTools(workspaceId, server.id);
  const updateTool = useUpdateTool(workspaceId);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [bulkPending, setBulkPending] = useState(false);
  const canManage = can("mcp.manage");

  const list = useMemo(() => tools.data ?? [], [tools.data]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list.filter((tool) => {
      if (q && !`${tool.qualified_name} ${tool.title ?? ""} ${tool.description ?? ""}`.toLowerCase().includes(q)) return false;
      if (filter === "enabled") return tool.enabled;
      if (filter === "disabled") return !tool.enabled;
      if (filter === "review") return tool.review_state !== "approved";
      return true;
    });
  }, [list, query, filter]);

  const inspectTool = list.find((t) => t.id === inspectId) ?? null;
  const reviewTool = list.find((t) => t.id === reviewId) ?? null;
  const readOnlyCandidates = list.filter(
    (t) => t.annotations?.read_only_hint && !t.enabled && t.is_available && t.review_state !== "changed" && t.policy !== "deny",
  );

  const patch = (tool: McpTool, body: Parameters<typeof updateTool.mutate>[0]["patch"], success?: string) =>
    updateTool.mutate(
      { toolId: tool.id, patch: body },
      {
        onSuccess: () => success && toast.success(success),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );

  const enableReadOnly = async () => {
    setBulkPending(true);
    let ok = 0;
    for (const tool of readOnlyCandidates) {
      try {
        await updateTool.mutateAsync({ toolId: tool.id, patch: { enabled: true } });
        ok++;
      } catch (error) {
        toast.error(`${tool.qualified_name}: ${errorMessage(error)}`);
      }
    }
    setBulkPending(false);
    if (ok) toast.success(`Enabled ${ok} read-only tool${ok === 1 ? "" : "s"}`);
  };

  if (tools.isPending) return <TableSkeleton rows={4} columns={5} />;
  if (tools.isError) return <ErrorState error={tools.error} onRetry={() => tools.refetch()} />;

  if (list.length === 0) {
    return (
      <EmptyState
        icon={Wrench}
        title="No tools discovered yet"
        description={
          server.enabled_capabilities.tools
            ? "Run discovery to fetch this server's tools. New tools start disabled until you enable them."
            : "Tool discovery is turned off for this server. Enable the Tools capability in its settings."
        }
        action={
          canManage && server.enabled_capabilities.tools ? (
            <Button onClick={onDiscover} disabled={discovering || !server.enabled}>
              Discover tools
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter tools"
            aria-label="Filter tools"
            className="pl-8"
          />
        </div>
        <Select value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Show">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All tools ({list.length})</SelectItem>
            <SelectItem value="enabled">Enabled</SelectItem>
            <SelectItem value="disabled">Disabled</SelectItem>
            <SelectItem value="review">Needs review</SelectItem>
          </SelectContent>
        </Select>
        {canManage && readOnlyCandidates.length > 0 && (
          <Button variant="outline" onClick={enableReadOnly} disabled={bulkPending}>
            Enable {readOnlyCandidates.length} read-only
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-56">Tool</TableHead>
              <TableHead className="min-w-40">Hints</TableHead>
              <TableHead>Review</TableHead>
              <TableHead className="min-w-44">Policy</TableHead>
              <TableHead>Enabled</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Inspect</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                  No tools match this filter.
                </TableCell>
              </TableRow>
            )}
            {filtered.map((tool) => {
              const switchReason = !canManage
                ? PERMISSION_REASONS["mcp.manage"]
                : !tool.is_available
                  ? "The server no longer advertises this tool."
                  : tool.review_state === "changed"
                    ? "Review the definition change before enabling."
                    : null;
              return (
                <TableRow key={tool.id} className={cn(!tool.is_available && "opacity-60")}>
                  <TableCell className="align-top">
                    <button
                      type="button"
                      onClick={() => setInspectId(tool.id)}
                      className="block max-w-80 text-left hover:underline"
                    >
                      <span className="block truncate font-mono text-xs font-medium">{tool.qualified_name}</span>
                      {tool.description && (
                        <span className="line-clamp-1 text-xs whitespace-normal text-muted-foreground">{tool.description}</span>
                      )}
                    </button>
                    {!tool.is_available && (
                      <Pill tone="danger" className="mt-1">
                        Unavailable
                      </Pill>
                    )}
                  </TableCell>
                  <TableCell className="align-top">
                    <AnnotationBadges annotations={tool.annotations} />
                  </TableCell>
                  <TableCell className="align-top">
                    <div className="flex flex-col items-start gap-1">
                      <ReviewStateBadge state={tool.review_state} />
                      {tool.review_state === "changed" && (
                        <Button variant="link" size="xs" className="h-auto p-0 text-xs" onClick={() => setReviewId(tool.id)}>
                          <ShieldAlert /> Review change
                        </Button>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="align-top">
                    <DisabledReason reason={canManage ? null : PERMISSION_REASONS["mcp.manage"]}>
                      <Select
                        value={tool.policy}
                        disabled={!canManage}
                        onValueChange={(value) => patch(tool, { policy: value as ToolPolicy }, `Policy set to ${POLICY_LABELS[value as ToolPolicy]}`)}
                      >
                        <SelectTrigger size="sm" className="w-40" aria-label={`Policy for ${tool.qualified_name}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="allow">Allow</SelectItem>
                          <SelectItem value="require_approval">Require approval</SelectItem>
                          <SelectItem value="deny">Deny</SelectItem>
                        </SelectContent>
                      </Select>
                    </DisabledReason>
                  </TableCell>
                  <TableCell className="align-top">
                    <DisabledReason reason={switchReason}>
                      <Switch
                        checked={tool.enabled}
                        disabled={Boolean(switchReason)}
                        aria-label={`${tool.enabled ? "Disable" : "Enable"} ${tool.qualified_name}`}
                        onCheckedChange={(checked) =>
                          patch(tool, { enabled: checked }, checked ? `Enabled ${tool.name}` : `Disabled ${tool.name}`)
                        }
                      />
                    </DisabledReason>
                  </TableCell>
                  <TableCell className="align-top">
                    <Button variant="ghost" size="icon-sm" aria-label={`Inspect ${tool.qualified_name}`} onClick={() => setInspectId(tool.id)}>
                      <Eye />
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        New tools start disabled. Read-only tools default to “Allow”; everything else defaults to “Require approval”.
        Policies are enforced by the backend for every caller — including the AI assistant.
      </p>

      <ToolInspector tool={inspectTool} server={server} open={Boolean(inspectTool)} onOpenChange={(o) => !o && setInspectId(null)} />
      <ReviewChangeDialog
        tool={reviewTool}
        open={Boolean(reviewTool)}
        onOpenChange={(o) => !o && setReviewId(null)}
        canManage={canManage}
        pending={updateTool.isPending}
        onAcknowledge={() => {
          if (!reviewTool) return;
          updateTool.mutate(
            { toolId: reviewTool.id, patch: { acknowledge_change: true } },
            {
              onSuccess: () => {
                toast.success("Change acknowledged. You can enable the tool again.");
                setReviewId(null);
              },
              onError: (error) => toast.error(errorMessage(error)),
            },
          );
        }}
      />
    </div>
  );
}
