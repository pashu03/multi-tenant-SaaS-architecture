"use client";

import {
  ArrowLeft,
  CheckCircle2,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plug,
  Radar,
  RefreshCw,
  Trash2,
  Unplug,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { PERMISSION_REASONS, useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { DisabledReason, PermissionButton } from "@/components/common/guard";
import { JsonView } from "@/components/common/json-view";
import { RelativeTime } from "@/components/common/relative-time";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill, ServerStatusPill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isApiError } from "@/lib/api/client";
import { errorMessage, messageForCode } from "@/lib/api/errors";
import type { DiscoveryResult, McpServer, TestResult } from "@/lib/api/types";
import { formatDateTime } from "@/lib/format";
import {
  useDeleteServer,
  useMcpServer,
  useServerAction,
  useServerPrompts,
  useServerResources,
} from "@/lib/queries";
import { ExecutionsTable } from "./executions-table";
import { ServerFormDialog } from "./server-form-dialog";
import { ToolsTab } from "./tools-table";

function discoverySummary(result: DiscoveryResult) {
  const parts = [
    result.added && `${result.added} added`,
    result.updated && `${result.updated} updated`,
    result.removed && `${result.removed} removed`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "No tool changes";
}

export function ServerDetail() {
  const params = useParams<{ serverId: string }>();
  const serverId = params.serverId;
  const { workspaceId } = useWorkspaceContext();
  const server = useMcpServer(workspaceId, serverId);

  if (server.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <TableSkeleton rows={4} columns={4} />
      </div>
    );
  }
  if (server.isError) {
    const missing = isApiError(server.error) && server.error.status === 404;
    return (
      <div className="space-y-4">
        <BackLink workspaceId={workspaceId} />
        {missing ? (
          <EmptyState title="Server not found" description="It may have been deleted, or it belongs to another workspace." />
        ) : (
          <ErrorState error={server.error} onRetry={() => server.refetch()} />
        )}
      </div>
    );
  }
  return <ServerDetailBody server={server.data} />;
}

function BackLink({ workspaceId }: { workspaceId: string }) {
  return (
    <Link href={`/w/${workspaceId}/mcp-servers`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-3.5" aria-hidden /> Custom MCP Servers
    </Link>
  );
}

function ServerDetailBody({ server }: { server: McpServer }) {
  const router = useRouter();
  const { workspaceId, can } = useWorkspaceContext();
  const actions = useServerAction(workspaceId, server.id);
  const remove = useDeleteServer(workspaceId);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [tab, setTab] = useState("tools");
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const canManage = can("mcp.manage");

  const runTest = () =>
    actions.test.mutate(undefined, {
      onSuccess: (result) => {
        setTestResult(result);
        if (result.ok) toast.success(`Connected in ${result.latency_ms ?? "?"} ms`);
        else toast.error(messageForCode(result.error?.code, result.error?.message));
      },
      onError: (error) => toast.error(errorMessage(error)),
    });

  const runDiscover = () =>
    actions.discover.mutate(undefined, {
      onSuccess: (result) => {
        setTab("tools");
        toast.success(discoverySummary(result), {
          description:
            result.changed_requiring_review > 0
              ? `${result.changed_requiring_review} tool${result.changed_requiring_review === 1 ? "" : "s"} changed and need review.`
              : `${result.tools.length} tools · ${result.resources_count} resources · ${result.prompts_count} prompts`,
        });
        const rejected = result.rejected ?? [];
        if (rejected.length > 0) {
          toast.warning(`${rejected.length} tool${rejected.length === 1 ? " was" : "s were"} rejected by the gateway`, {
            description: rejected
              .slice(0, 5)
              .map((r) => [r.name, r.reason].filter(Boolean).join(": ") || "invalid definition")
              .join("\n"),
          });
        }
      },
      onError: (error) => toast.error(errorMessage(error)),
    });

  const busy = actions.test.isPending || actions.discover.isPending || actions.reconnect.isPending || actions.disconnect.isPending;

  return (
    <div className="space-y-6">
      <BackLink workspaceId={workspaceId} />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-semibold tracking-tight">{server.name}</h1>
            <ServerStatusPill status={server.status} />
            {server.tools_needing_review > 0 && <Pill tone="warning">{server.tools_needing_review} tools to review</Pill>}
          </div>
          <p className="truncate font-mono text-xs text-muted-foreground">{server.url}</p>
          {server.description && <p className="max-w-2xl text-sm text-muted-foreground">{server.description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PermissionButton permission="mcp.manage" variant="outline" onClick={runTest} disabled={busy}>
            {actions.test.isPending ? <Spinner /> : <Radar />} Test connection
          </PermissionButton>
          <PermissionButton
            permission="mcp.manage"
            onClick={runDiscover}
            disabled={busy}
            disabledReason={!server.enabled ? "Reconnect the server to discover tools." : null}
          >
            {actions.discover.isPending ? <Spinner /> : <RefreshCw />} Discover tools
          </PermissionButton>
          <DisabledReason reason={canManage ? null : PERMISSION_REASONS["mcp.manage"]}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="More server actions" disabled={!canManage}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setEditOpen(true)}>
                  <Pencil /> Edit configuration
                </DropdownMenuItem>
                {server.enabled ? (
                  <DropdownMenuItem
                    onSelect={() =>
                      actions.disconnect.mutate(undefined, {
                        onSuccess: () => toast.message("Server disconnected. Its tools can't run until you reconnect."),
                        onError: (error) => toast.error(errorMessage(error)),
                      })
                    }
                  >
                    <Unplug /> Disconnect
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onSelect={() =>
                      actions.reconnect.mutate(undefined, {
                        onSuccess: (s) =>
                          s.enabled ? toast.success("Server reconnected") : toast.error(s.last_error ?? "Connection test failed"),
                        onError: (error) => toast.error(errorMessage(error)),
                      })
                    }
                  >
                    <Plug /> Reconnect
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setDeleteOpen(true)}>
                  <Trash2 /> Delete server
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </DisabledReason>
        </div>
      </div>

      {!server.enabled && (
        <div role="status" className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          This server is disconnected. Its tools are blocked until an admin reconnects it.
        </div>
      )}

      {testResult && <TestResultCard result={testResult} onDismiss={() => setTestResult(null)} />}

      <Tabs value={tab} onValueChange={setTab}>
        <div className="overflow-x-auto">
          <TabsList variant="line">
            <TabsTrigger value="tools">
              Tools <span className="text-muted-foreground tabular-nums">{server.tool_count}</span>
            </TabsTrigger>
            <TabsTrigger value="resources">Resources</TabsTrigger>
            <TabsTrigger value="prompts">Prompts</TabsTrigger>
            <TabsTrigger value="executions">Executions</TabsTrigger>
            <TabsTrigger value="details">Details</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="tools" className="pt-3">
          <ToolsTab server={server} onDiscover={runDiscover} discovering={actions.discover.isPending} />
        </TabsContent>
        <TabsContent value="resources" className="pt-3">
          <ResourcesTab server={server} active={tab === "resources"} />
        </TabsContent>
        <TabsContent value="prompts" className="pt-3">
          <PromptsTab server={server} active={tab === "prompts"} />
        </TabsContent>
        <TabsContent value="executions" className="pt-3">
          {tab === "executions" && <ExecutionsTable serverId={server.id} showServer={false} />}
        </TabsContent>
        <TabsContent value="details" className="pt-3">
          <DetailsTab server={server} />
        </TabsContent>
      </Tabs>

      <ServerFormDialog workspaceId={workspaceId} open={editOpen} onOpenChange={setEditOpen} server={server} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete ${server.name}?`}
        description={
          <>
            <p>This removes the server, its discovered tools and its stored credentials. Execution history is kept for auditing.</p>
          </>
        }
        confirmText={server.name}
        confirmLabel="Delete server"
        destructive
        pending={remove.isPending}
        error={remove.isError ? errorMessage(remove.error) : undefined}
        onConfirm={() =>
          remove.mutate(server.id, {
            onSuccess: () => {
              toast.success(`${server.name} deleted`);
              router.replace(`/w/${workspaceId}/mcp-servers`);
            },
          })
        }
      />
    </div>
  );
}

function TestResultCard({ result, onDismiss }: { result: TestResult; onDismiss: () => void }) {
  return (
    <div
      role="status"
      className={
        result.ok
          ? "flex flex-wrap items-start gap-3 rounded-lg border border-success/30 bg-success/5 p-3 text-sm"
          : "flex flex-wrap items-start gap-3 rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm"
      }
    >
      {result.ok ? (
        <CheckCircle2 className="mt-0.5 size-4 text-success" aria-hidden />
      ) : (
        <XCircle className="mt-0.5 size-4 text-danger" aria-hidden />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{result.ok ? "Connection succeeded" : "Connection failed"}</p>
        {result.ok ? (
          <p className="text-muted-foreground">
            {result.latency_ms !== null && `${result.latency_ms} ms · `}
            {result.server_info?.name ?? "Unknown server"}
            {result.server_info?.version ? ` v${result.server_info.version}` : ""} · protocol {result.protocol_version ?? "—"}
          </p>
        ) : (
          <p className="break-words text-muted-foreground">
            {messageForCode(result.error?.code)}{" "}
            {result.error?.message && <span className="block text-xs whitespace-pre-wrap">{result.error.message}</span>}
          </p>
        )}
      </div>
      <Button variant="ghost" size="xs" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

function ResourcesTab({ server, active }: { server: McpServer; active: boolean }) {
  const { workspaceId } = useWorkspaceContext();
  const resources = useServerResources(workspaceId, server.id, active);
  if (!server.enabled_capabilities.resources) {
    return <EmptyState icon={FileText} title="Resources are turned off" description="Enable the Resources capability in this server's configuration to discover them." />;
  }
  if (resources.isPending) return <TableSkeleton rows={3} columns={3} />;
  if (resources.isError) return <ErrorState error={resources.error} onRetry={() => resources.refetch()} />;
  if (resources.data.length === 0)
    return <EmptyState icon={FileText} title="No resources" description="This server didn't advertise any resources during the last discovery." />;
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Resource</TableHead>
            <TableHead>URI</TableHead>
            <TableHead className="hidden md:table-cell">Type</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {resources.data.map((resource) => (
            <TableRow key={resource.uri}>
              <TableCell className="max-w-72">
                <span className="block truncate font-medium">{resource.title ?? resource.name ?? "Untitled"}</span>
                {resource.description && <span className="line-clamp-2 text-xs whitespace-normal text-muted-foreground">{resource.description}</span>}
              </TableCell>
              <TableCell className="max-w-80 truncate font-mono text-xs">{resource.uri}</TableCell>
              <TableCell className="hidden text-xs md:table-cell">{resource.mime_type ?? "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function PromptsTab({ server, active }: { server: McpServer; active: boolean }) {
  const { workspaceId } = useWorkspaceContext();
  const prompts = useServerPrompts(workspaceId, server.id, active);
  if (!server.enabled_capabilities.prompts) {
    return <EmptyState icon={MessageSquare} title="Prompts are turned off" description="Enable the Prompts capability in this server's configuration to discover them." />;
  }
  if (prompts.isPending) return <TableSkeleton rows={3} columns={2} />;
  if (prompts.isError) return <ErrorState error={prompts.error} onRetry={() => prompts.refetch()} />;
  if (prompts.data.length === 0)
    return <EmptyState icon={MessageSquare} title="No prompts" description="This server didn't advertise any prompts during the last discovery." />;
  return (
    <ul className="divide-y rounded-lg border">
      {prompts.data.map((prompt) => (
        <li key={prompt.name} className="space-y-1.5 p-4">
          <p className="font-mono text-sm font-medium">{prompt.name}</p>
          {(prompt.title || prompt.description) && (
            <p className="text-sm whitespace-pre-wrap text-muted-foreground">{prompt.description ?? prompt.title}</p>
          )}
          {prompt.arguments.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {prompt.arguments.map((arg) => (
                <Pill key={arg.name} tone={arg.required ? "brand" : "neutral"} title={arg.description ?? undefined}>
                  {arg.name}
                  {arg.required ? " *" : ""}
                </Pill>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function DetailsTab({ server }: { server: McpServer }) {
  const rows: [string, React.ReactNode][] = [
    ["Transport", server.transport === "sse" ? "SSE (legacy)" : "Streamable HTTP"],
    [
      "Authentication",
      server.auth_type === "none"
        ? "None"
        : `${server.auth_type === "api_key" ? "API key" : server.auth_type === "bearer" ? "Bearer token" : "OAuth"}${server.has_credential ? ` · stored ${server.credential_hint ?? ""}` : " · missing"}`,
    ],
    ["Custom headers", server.custom_header_names.length ? server.custom_header_names.join(", ") : "None"],
    ["Timeout", `${server.timeout_seconds} s`],
    [
      "Capabilities used",
      (["tools", "resources", "prompts"] as const).filter((k) => server.enabled_capabilities[k]).join(", ") || "None",
    ],
    ["Protocol version", server.protocol_version ?? "Not negotiated yet"],
    ["Server", server.server_info?.name ? `${server.server_info.name}${server.server_info.version ? ` v${server.server_info.version}` : ""}` : "—"],
    ["Last checked", <RelativeTime key="lc" value={server.last_checked_at} />],
    ["Consecutive failures", String(server.consecutive_failures)],
    ["Created", formatDateTime(server.created_at)],
    ["Updated", formatDateTime(server.updated_at)],
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <dl className="divide-y rounded-lg border text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[150px_1fr] gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-3">
        {server.last_error && (
          <div className="space-y-1 rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm">
            <p className="font-medium">Last error</p>
            <p className="text-xs break-words whitespace-pre-wrap text-muted-foreground">{server.last_error}</p>
          </div>
        )}
        <JsonView value={server.capabilities ?? {}} label="advertised capabilities" />
      </div>
    </div>
  );
}
