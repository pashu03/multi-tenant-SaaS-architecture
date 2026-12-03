"use client";

import { Play, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { RelativeTime } from "@/components/common/relative-time";
import { TableSkeleton, ErrorState } from "@/components/common/states";
import { AnnotationBadges, Pill } from "@/components/common/status";
import { ToolInspectorBody } from "@/components/mcp/tool-inspector";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/lib/api/errors";
import type { Connection, McpTool, ToolPolicy } from "@/lib/api/types";
import { useConnectionTools, useTestConnection, useUpdateConnectionTool } from "@/lib/queries";
import { AppIcon } from "./app-icon";

const POLICY_TEXT: Record<ToolPolicy, string> = {
  allow: "Run directly",
  require_approval: "Ask me first",
  deny: "Never run",
};

/** The actions of one of *my* connections: what each can do, its safety setting, and a runner. */
export function ConnectionSheet({
  connection,
  open,
  onOpenChange,
}: {
  connection: Connection | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="center" className="gap-0 overflow-y-auto sm:max-w-3xl">
        {connection && <SheetBody key={connection.id} connection={connection} />}
      </SheetContent>
    </Sheet>
  );
}

function SheetBody({ connection }: { connection: Connection }) {
  const { workspaceId } = useWorkspaceContext();
  const tools = useConnectionTools(workspaceId, connection.id);
  const update = useUpdateConnectionTool(workspaceId, connection.id);
  const test = useTestConnection(workspaceId);
  const [running, setRunning] = useState<McpTool | null>(null);

  const patch = (tool: McpTool, body: { enabled?: boolean; policy?: ToolPolicy }, done: string) =>
    update.mutate(
      { toolId: tool.id, patch: body },
      { onSuccess: () => toast.success(done), onError: (error) => toast.error(errorMessage(error)) },
    );

  const sorted = [...(tools.data ?? [])].sort(
    (a, b) => Number(!a.annotations?.read_only_hint) - Number(!b.annotations?.read_only_hint) || a.name.localeCompare(b.name),
  );

  if (running) {
    return (
      <ToolInspectorBody
        key={running.id}
        tool={running}
        connectionId={connection.id}
        onBack={() => setRunning(null)}
      />
    );
  }

  return (
    <>
      <SheetHeader className="border-b pr-12">
        <div className="flex items-center gap-3">
          <AppIcon appKey={connection.connector_key} name={connection.connector_name} size="lg" />
          <div className="min-w-0">
            <SheetTitle>{connection.connector_name}</SheetTitle>
            <SheetDescription className="truncate">Connected as {connection.account_label}</SheetDescription>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-2 text-xs text-muted-foreground">
          <Pill tone={connection.status === "active" ? "success" : "danger"}>
            {connection.status === "active" ? "Active" : "Reconnect needed"}
          </Pill>
          <span>
            Last used <RelativeTime value={connection.last_used_at} />
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            disabled={test.isPending}
            onClick={() =>
              test.mutate(connection.id, {
                onSuccess: (r) =>
                  r.ok ? toast.success("Connection works") : toast.error(r.error?.message ?? "Connection failed"),
                onError: (error) => toast.error(errorMessage(error)),
              })
            }
          >
            {test.isPending ? <Spinner /> : <RefreshCw />} Test connection
          </Button>
        </div>
      </SheetHeader>

      <div className="space-y-3 p-4">
        <p className="text-sm text-muted-foreground">
          These are the actions OmniDesk can take with your {connection.connector_name} account. Only you can run them
          or see their results. Anything that sends, posts or changes data asks you first.
        </p>
        {tools.isPending ? (
          <TableSkeleton rows={4} columns={3} />
        ) : tools.isError ? (
          <ErrorState error={tools.error} onRetry={() => tools.refetch()} />
        ) : (
          <ul className="divide-y rounded-lg border">
            {sorted.map((tool) => (
              <li key={tool.id} className="flex flex-col gap-3 p-3 md:flex-row md:items-center">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{tool.title ?? tool.name}</p>
                    <AnnotationBadges annotations={tool.annotations} />
                  </div>
                  {tool.description && <p className="text-sm text-muted-foreground">{tool.description}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Switch
                    checked={tool.enabled}
                    aria-label={`${tool.enabled ? "Turn off" : "Turn on"} ${tool.title ?? tool.name}`}
                    onCheckedChange={(enabled) =>
                      patch(tool, { enabled }, `${tool.title ?? tool.name} turned ${enabled ? "on" : "off"}`)
                    }
                  />
                  <Select
                    value={tool.policy}
                    onValueChange={(value) =>
                      patch(tool, { policy: value as ToolPolicy }, `${tool.title ?? tool.name}: ${POLICY_TEXT[value as ToolPolicy]}`)
                    }
                  >
                    <SelectTrigger size="sm" className="w-36" aria-label={`When to run ${tool.title ?? tool.name}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(POLICY_TEXT) as ToolPolicy[]).map((p) => (
                        <SelectItem key={p} value={p}>
                          {POLICY_TEXT[p]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button size="sm" variant="outline" onClick={() => setRunning(tool)} disabled={!tool.enabled}>
                    <Play /> Run
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
