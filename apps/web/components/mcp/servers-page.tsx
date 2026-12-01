"use client";

import { Plus, Server, ShieldCheck, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { PermissionButton } from "@/components/common/guard";
import { PageHeader } from "@/components/common/page-header";
import { RelativeTime } from "@/components/common/relative-time";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill, ServerStatusPill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatLimit } from "@/lib/plans";
import { useMcpServers } from "@/lib/queries";
import { useUIEvents } from "@/lib/stores/ui";
import { ServerFormDialog } from "./server-form-dialog";

export function ServersPage() {
  const router = useRouter();
  const { workspaceId, workspace, can } = useWorkspaceContext();
  const servers = useMcpServers(workspaceId);
  const open = useUIEvents((s) => s.createServerOpen);
  const setOpen = useUIEvents((s) => s.setCreateServerOpen);
  const limit = workspace.limits.mcp_servers;
  const used = servers.data?.length ?? workspace.usage.mcp_servers ?? 0;
  const atLimit = typeof limit === "number" && used >= limit;

  const addButton = (
    <PermissionButton
      permission="mcp.manage"
      disabledReason={atLimit ? `Your ${workspace.plan.name} plan allows ${limit} MCP server${limit === 1 ? "" : "s"}.` : null}
      onClick={() => setOpen(true)}
    >
      <Plus /> Add MCP server
    </PermissionButton>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Custom MCP Servers"
        description="Register remote MCP servers for this workspace. Their tools are discovered dynamically, start disabled, and run under the policies you set."
        actions={
          <>
            <span className="text-xs text-muted-foreground tabular-nums">
              {used} / {formatLimit(limit)} servers
            </span>
            {addButton}
          </>
        }
      />

      {servers.isPending ? (
        <TableSkeleton rows={3} columns={5} />
      ) : servers.isError ? (
        <ErrorState error={servers.error} onRetry={() => servers.refetch()} />
      ) : servers.data.length === 0 ? (
        <EmptyState
          icon={Server}
          title="No MCP servers yet"
          description="Add a remote MCP server (Streamable HTTP or SSE). You'll be able to test the connection, discover its tools and decide which ones can run."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild variant="outline">
                <Link href={`/w/${workspaceId}/mcp-marketplace`}>
                  <Store /> Browse the marketplace
                </Link>
              </Button>
              {can("mcp.manage") ? (
                addButton
              ) : (
                <p className="w-full text-sm text-muted-foreground">Ask an owner or admin to add one.</p>
              )}
            </div>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-56">Server</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Transport</TableHead>
                <TableHead>Tools</TableHead>
                <TableHead className="hidden lg:table-cell">Last checked</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {servers.data.map((server) => {
                const href = `/w/${workspaceId}/mcp-servers/${server.id}`;
                return (
                  <TableRow key={server.id} className="cursor-pointer" onClick={() => router.push(href)}>
                    <TableCell>
                      <Link href={href} className="block max-w-96" onClick={(e) => e.stopPropagation()}>
                        <span className="block truncate font-medium hover:underline">{server.name}</span>
                        <span className="block truncate font-mono text-xs text-muted-foreground">{server.url}</span>
                      </Link>
                    </TableCell>
                    <TableCell>
                      <ServerStatusPill status={server.status} />
                    </TableCell>
                    <TableCell className="hidden text-xs md:table-cell">
                      {server.transport === "sse" ? "SSE" : "Streamable HTTP"}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs tabular-nums">
                          {server.enabled_tool_count} / {server.tool_count} enabled
                        </span>
                        {server.tools_needing_review > 0 && <Pill tone="warning">{server.tools_needing_review} to review</Pill>}
                      </div>
                    </TableCell>
                    <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                      <RelativeTime value={server.last_checked_at} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <div className="flex items-start gap-3 rounded-lg border bg-muted/30 p-4 text-sm">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="space-y-1 text-muted-foreground">
          <p className="font-medium text-foreground">How the gateway protects you</p>
          <p>
            Server URLs are checked so requests can&apos;t reach private networks or cloud metadata endpoints. Credentials
            are encrypted per workspace and sent only to their own server. Tool output is treated as untrusted, and
            definition changes disable the tool until reviewed.
          </p>
        </div>
      </div>

      <ServerFormDialog
        workspaceId={workspaceId}
        open={open}
        onOpenChange={setOpen}
        onSaved={(server) => router.push(`/w/${workspaceId}/mcp-servers/${server.id}`)}
      />
    </div>
  );
}
