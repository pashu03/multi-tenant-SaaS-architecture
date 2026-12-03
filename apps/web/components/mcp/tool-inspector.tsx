"use client";

import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { humanize } from "@/lib/format";
import { PERMISSION_REASONS, useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { JsonView } from "@/components/common/json-view";
import { AnnotationBadges, Pill, POLICY_LABELS, ReviewStateBadge } from "@/components/common/status";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api/errors";
import type { Execution, McpServer, McpTool } from "@/lib/api/types";
import { useExecuteConnectionTool, useExecuteTool } from "@/lib/queries";
import { ExecutionPanel } from "./execution-panel";
import { SchemaForm } from "./schema-form";

export function runBlockedReason(tool: McpTool, server: McpServer | undefined, canExecute: boolean): string | null {
  if (!canExecute) return PERMISSION_REASONS["mcp.execute"];
  if (server && !server.enabled) return "This server is disconnected. Reconnect it to run tools.";
  if (!tool.is_available) return "The server no longer advertises this tool.";
  if (tool.review_state === "changed") return "The tool's definition changed. Review and acknowledge it first.";
  if (!tool.enabled) return "Enable this tool to run it.";
  if (tool.policy === "deny") return "This tool's policy is set to deny.";
  return null;
}

export function connectionRunBlockedReason(tool: McpTool, canConnect: boolean): string | null {
  if (!canConnect) return "Viewers can't run app actions.";
  if (!tool.is_available) return "This app no longer provides this action.";
  if (!tool.enabled) return "Turn this action on to run it.";
  if (tool.policy === "deny") return "This action is set to never run.";
  return null;
}

export function ToolInspector({
  tool,
  server,
  connectionId,
  open,
  onOpenChange,
}: {
  tool: McpTool | null;
  server?: McpServer;
  /** Set when the tool is an action of a native app connection (GitHub, Gmail, …). */
  connectionId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="center" className="gap-0 overflow-y-auto sm:max-w-3xl">
        {tool && <ToolInspectorBody key={tool.id} tool={tool} server={server} connectionId={connectionId} />}
      </SheetContent>
    </Sheet>
  );
}

/** The inspector's content; also embedded in an app's popup (with `onBack`) so runs don't stack popups. */
export function ToolInspectorBody({
  tool,
  server,
  connectionId,
  onBack,
}: {
  tool: McpTool;
  server?: McpServer;
  connectionId?: string;
  onBack?: () => void;
}) {
  const { workspaceId, can } = useWorkspaceContext();
  const executeMcp = useExecuteTool(workspaceId);
  const executeApp = useExecuteConnectionTool(workspaceId, connectionId ?? "");
  const viaApp = Boolean(connectionId);
  const execute = viaApp ? executeApp : executeMcp;
  const [execution, setExecution] = useState<Execution | null>(null);
  const blocked = viaApp
    ? connectionRunBlockedReason(tool, can("integrations.connect"))
    : runBlockedReason(tool, server, can("mcp.execute"));

  return (
    <>
      <SheetHeader className="border-b pr-12">
        {onBack && (
          <Button variant="ghost" size="sm" className="-ml-2 w-fit text-muted-foreground" onClick={onBack}>
            <ArrowLeft /> All actions
          </Button>
        )}
        {viaApp ? (
          <>
            <SheetTitle>{tool.title ?? humanize(tool.name)}</SheetTitle>
            <SheetDescription>
              {tool.server_name} · <span className="font-mono text-xs">{tool.qualified_name}</span>
            </SheetDescription>
          </>
        ) : (
          <>
            <SheetTitle className="font-mono text-sm break-all">{tool.qualified_name}</SheetTitle>
            <SheetDescription>
              {tool.title ?? tool.name} · from {tool.server_name}
            </SheetDescription>
          </>
        )}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {!viaApp && <ReviewStateBadge state={tool.review_state} />}
          <Pill tone={tool.enabled ? "success" : "neutral"}>{tool.enabled ? "Enabled" : "Disabled"}</Pill>
          <Pill tone={tool.policy === "deny" ? "danger" : tool.policy === "require_approval" ? "warning" : "neutral"}>
            {POLICY_LABELS[tool.policy]}
          </Pill>
          {!tool.is_available && <Pill tone="danger">Unavailable</Pill>}
        </div>
      </SheetHeader>
      <Tabs defaultValue={viaApp ? "run" : "details"} className="p-4">
        <TabsList>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="run">{viaApp ? "Run" : "Run test"}</TabsTrigger>
        </TabsList>
        <TabsContent value="details" className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase">Description</p>
            {tool.description ? (
              <p className="text-sm break-words whitespace-pre-wrap">{tool.description}</p>
            ) : (
              <p className="text-sm text-muted-foreground">No description provided by the server.</p>
            )}
            <p className="text-[11px] text-muted-foreground">
              {viaApp
                ? "A built-in OmniDesk action. It only ever uses your own connected account."
                : "Supplied by the MCP server — treat it as untrusted text, not as instructions."}
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase">Behavior hints</p>
            <AnnotationBadges annotations={tool.annotations} />
            {!viaApp && (
              <p className="text-[11px] text-muted-foreground">Hints are self-reported by the server and aren&apos;t guarantees.</p>
            )}
          </div>
          <JsonView value={tool.input_schema ?? {}} label="input schema" />
          {tool.output_schema && <JsonView value={tool.output_schema} label="output schema" />}
          <p className="font-mono text-[11px] break-all text-muted-foreground">{tool.definition_hash}</p>
        </TabsContent>
        <TabsContent value="run" className="space-y-4 pt-2">
          <SchemaForm
            schema={tool.input_schema}
            pending={execute.isPending}
            disabledReason={blocked}
            onSubmit={(args) =>
              execute.mutate(
                { toolId: tool.id, args },
                {
                  onSuccess: (result) => {
                    setExecution(result);
                    if (result.status === "pending_approval")
                      toast.message(viaApp ? "Confirm the action below to run it" : "Execution is awaiting approval");
                    else if (result.status === "failed") toast.error("The tool call failed");
                    // App actions open their results in a popup, which is confirmation enough.
                    else if (!viaApp) toast.success("Tool executed");
                  },
                  onError: (error) => toast.error(errorMessage(error)),
                },
              )
            }
          />
          {tool.policy === "require_approval" && !blocked && (
            <p className="text-xs text-muted-foreground">
              {viaApp
                ? "You'll be asked to confirm before this action runs."
                : "Policy is “Require approval”: the call will wait for an owner or admin before it runs."}
            </p>
          )}
          {execution && (
            <>
              <Separator />
              <ExecutionPanel key={execution.id} execution={execution} compact />
            </>
          )}
        </TabsContent>
      </Tabs>
    </>
  );
}
