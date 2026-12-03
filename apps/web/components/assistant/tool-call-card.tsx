"use client";

import { Check, ChevronDown, Clock, Loader2, ShieldAlert, Wrench, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { JsonView } from "@/components/common/json-view";
import { Pill } from "@/components/common/status";
import { ToolResult } from "@/components/mcp/execution-panel";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { errorMessage } from "@/lib/api/errors";
import type { ChatPart, Execution } from "@/lib/api/types";
import { useApproval, useMe } from "@/lib/queries";
import { cn } from "@/lib/utils";

type Tone = "neutral" | "success" | "warning" | "danger";

function statusOf(part: ChatPart): { label: string; tone: Tone; icon: typeof Check } {
  const status = part.execution?.status ?? part.status;
  switch (status) {
    case "succeeded":
      return { label: "Done", tone: "success", icon: Check };
    case "pending_approval":
      return { label: "Needs your approval", tone: "warning", icon: Clock };
    case "rejected":
      return { label: "Rejected", tone: "neutral", icon: X };
    case "failed":
    case "blocked":
      return { label: status === "blocked" ? "Not allowed" : "Failed", tone: "danger", icon: X };
    case undefined:
    case null:
    case "running":
      return part.error ? { label: "Not run", tone: "danger", icon: X } : { label: "Running", tone: "neutral", icon: Loader2 };
    default:
      return { label: String(status), tone: "neutral", icon: Wrench };
  }
}

/** One action the assistant took, with its arguments and (once finished) its result. */
export function ToolCallCard({ part }: { part: ChatPart }) {
  const [open, setOpen] = useState(false);
  const state = statusOf(part);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border bg-card text-sm">
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2 text-left">
        <Wrench className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium">{part.title ?? part.name}</span>
          {part.source && <span className="text-muted-foreground"> · {part.source}</span>}
        </span>
        <Pill tone={state.tone} icon={state.icon} className={cn(state.label === "Running" && "[&_svg]:animate-spin")}>
          {state.label}
        </Pill>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 border-t px-3 py-3">
        <JsonView value={part.arguments ?? {}} label="arguments" maxHeight="12rem" />
        {part.error && <p className="text-xs text-danger">{part.error}</p>}
        {part.execution?.error && <p className="text-xs text-danger">{part.execution.error.message}</p>}
        {part.execution?.result && <ToolResult execution={part.execution} previewClassName="max-h-96 overflow-y-auto" />}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * An action waiting for approval. App actions are confirmed by their owner (you); MCP-server tools by a
 * workspace owner or admin. `onDecided` fires once a decision is recorded.
 */
export function ApprovalCard({ execution, part, onDecided }: { execution: Execution; part: ChatPart; onDecided: (id: string) => void }) {
  const { workspaceId, can } = useWorkspaceContext();
  const me = useMe();
  const { approve, reject } = useApproval(workspaceId);
  const viaApp = Boolean(execution.connection_id);
  const canDecide = viaApp ? execution.requested_by?.id === me.data?.id : can("mcp.approve");
  const busy = approve.isPending || reject.isPending;

  return (
    <div className="space-y-3 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            The assistant wants to run <span className="font-semibold">{part.title ?? execution.tool_name}</span>
            {part.source ? ` on ${part.source}` : ""}.
          </p>
          <p className="text-xs text-muted-foreground">
            {canDecide
              ? "Check the details, then approve to run it or reject to skip it."
              : "An owner or admin has to approve this. The conversation continues once they decide."}
          </p>
        </div>
      </div>
      <JsonView value={execution.arguments ?? {}} label="what it will send" maxHeight="12rem" />
      {canDecide && (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              approve.mutate(execution.id, {
                onSuccess: () => onDecided(execution.id),
                onError: (error) => toast.error(errorMessage(error)),
              })
            }
          >
            {approve.isPending ? <Spinner /> : <Check />} Approve & run
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              reject.mutate(execution.id, {
                onSuccess: () => onDecided(execution.id),
                onError: (error) => toast.error(errorMessage(error)),
              })
            }
          >
            {reject.isPending ? <Spinner /> : <X />} Reject
          </Button>
        </div>
      )}
    </div>
  );
}
