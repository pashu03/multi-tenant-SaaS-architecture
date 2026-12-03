"use client";

import { Check, Clock, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { JsonView } from "@/components/common/json-view";
import { ExecutionStatusBadge, Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { describeResult, ResultContext, ResultPreview, resultData } from "./result-view";
import { errorMessage, messageForCode } from "@/lib/api/errors";
import type { Execution, ToolContentItem } from "@/lib/api/types";
import { formatDateTime, formatDuration, humanize } from "@/lib/format";
import { useApproval, useExecution, useMe } from "@/lib/queries";
import { cn } from "@/lib/utils";

function approxBytes(base64: string) {
  return Math.round((base64.length * 3) / 4);
}

function ContentItem({ item }: { item: ToolContentItem }) {
  if (item.type === "text" && typeof item.text === "string") {
    return <JsonView text={item.text} label="output" maxHeight="20rem" />;
  }
  if ((item.type === "image" || item.type === "audio") && typeof item.data === "string") {
    const mime = item.mimeType ?? item.mime_type ?? "unknown";
    // Binary payloads are never rendered — only described — because tool output is untrusted.
    const { data, ...rest } = item;
    return (
      <JsonView
        value={{ ...rest, data: `[${mime}, ~${Math.max(1, Math.round(approxBytes(data) / 1024))} KB base64 omitted]` }}
        label={item.type}
      />
    );
  }
  return <JsonView value={item} label={item.type || "content"} />;
}

function ResultFlags({ execution }: { execution: Execution }) {
  const result = execution.result;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Pill
        tone="warning"
        icon={ShieldAlert}
        title="Content from an external service. It's shown as plain text and never followed as instructions."
      >
        Untrusted tool output
      </Pill>
      {result?.is_error && <Pill tone="danger">Tool reported an error</Pill>}
      {result?.truncated && <Pill tone="neutral">Truncated by gateway</Pill>}
    </div>
  );
}

/** Raw content blocks exactly as returned (text, structured JSON, described binaries). */
function RawResult({ execution }: { execution: Execution }) {
  const result = execution.result;
  return (
    <div className="space-y-2">
      {result?.content.map((item, index) => <ContentItem key={index} item={item} />)}
      {result?.structured_content != null && <JsonView value={result.structured_content} label="structured content" />}
    </div>
  );
}

export function ToolResult({ execution, previewClassName }: { execution: Execution; previewClassName?: string }) {
  const result = execution.result;
  const data = resultData(execution);
  const info = data === undefined ? null : describeResult(data);
  if (result && result.content.length === 0 && result.structured_content == null) {
    return (
      <div className="space-y-2">
        <ResultFlags execution={execution} />
        <p className="text-sm text-muted-foreground">The tool returned no content.</p>
      </div>
    );
  }
  if (!info) {
    return (
      <div className="space-y-2">
        <ResultFlags execution={execution} />
        <RawResult execution={execution} />
      </div>
    );
  }
  return (
    <Tabs defaultValue="preview" className="gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList>
          <TabsTrigger value="preview">Preview</TabsTrigger>
          <TabsTrigger value="raw">Raw data</TabsTrigger>
        </TabsList>
        <ResultFlags execution={execution} />
      </div>
      <TabsContent value="preview" className={previewClassName}>
        <ResultContext.Provider value={execution}>
          <ResultPreview data={data} info={info} />
        </ResultContext.Provider>
      </TabsContent>
      <TabsContent value="raw">
        <RawResult execution={execution} />
      </TabsContent>
    </Tabs>
  );
}

/** Live view of one execution: status, approval actions, result or error. */
export function ExecutionPanel({ execution: initial, compact = false }: { execution: Execution; compact?: boolean }) {
  const { workspaceId, can } = useWorkspaceContext();
  const query = useExecution(workspaceId, initial.id, initial);
  const execution = query.data ?? initial;
  const { approve, reject } = useApproval(workspaceId);
  const me = useMe();
  // Actions on a personal app connection are confirmed by its owner; MCP-server calls by owners/admins.
  const viaApp = Boolean(execution.connection_id);
  const canApprove = viaApp ? execution.requested_by?.id === me.data?.id : can("mcp.approve");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <ExecutionStatusBadge status={execution.status} />
        <span className="text-xs text-muted-foreground">
          {execution.duration_ms !== null ? formatDuration(execution.duration_ms) : null}
          {execution.duration_ms !== null && " · "}
          {humanize(execution.source)}
        </span>
      </div>

      {execution.status === "pending_approval" && (
        <div className="space-y-3 rounded-md border border-warning/30 bg-warning/5 p-3">
          <div className="flex items-start gap-2 text-sm">
            <Clock className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <p>
              {viaApp ? "This action needs your confirmation before it runs. " : "This tool's policy requires approval before it runs. "}
              {canApprove
                ? "Review the arguments below, then approve or reject."
                : "An owner or admin needs to approve it — you'll see the result here once they do."}
            </p>
          </div>
          {canApprove && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={approve.isPending || reject.isPending}
                onClick={() =>
                  approve.mutate(execution.id, {
                    onSuccess: (done) =>
                      done.status === "succeeded"
                        ? toast.success("Approved and executed")
                        : toast.message(`Approved · ${humanize(done.status)}`),
                    onError: (error) => toast.error(errorMessage(error)),
                  })
                }
              >
                {approve.isPending ? <Spinner /> : <Check />} Approve & run
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={approve.isPending || reject.isPending}
                onClick={() =>
                  reject.mutate(execution.id, {
                    onSuccess: () => toast.message("Execution rejected"),
                    onError: (error) => toast.error(errorMessage(error)),
                  })
                }
              >
                {reject.isPending ? <Spinner /> : <X />} Reject
              </Button>
            </div>
          )}
        </div>
      )}

      {!compact && (
        <JsonView value={execution.arguments ?? {}} label="arguments" maxHeight="14rem" />
      )}

      {execution.error && (
        <div role="alert" className="space-y-1 rounded-md border border-danger/30 bg-danger/5 p-3 text-sm">
          <p className="font-medium">
            {messageForCode(execution.error.code, humanize(execution.error.code))}{" "}
            <span className="font-mono text-xs text-muted-foreground">({execution.error.code})</span>
          </p>
          {execution.error.message && (
            <p className="text-xs break-words whitespace-pre-wrap text-muted-foreground">{execution.error.message}</p>
          )}
        </div>
      )}

      {execution.result && <ToolResult execution={execution} />}

      {!compact && (
        <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-3 text-xs sm:grid-cols-3")}>
          <Meta label="Requested by" value={execution.requested_by?.full_name ?? "—"} />
          <Meta label="Approved by" value={execution.approved_by?.full_name ?? "—"} />
          <Meta label="Created" value={formatDateTime(execution.created_at)} />
          <Meta label="Started" value={formatDateTime(execution.started_at)} />
          <Meta label="Finished" value={formatDateTime(execution.finished_at)} />
          <Meta label={execution.connection_id ? "App" : "Server"} value={execution.server_name} />
        </dl>
      )}
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="truncate">{value}</dd>
    </div>
  );
}
