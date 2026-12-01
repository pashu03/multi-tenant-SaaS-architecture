"use client";

import { ArrowRight, Blocks, ExternalLink, Plug, Plus, Search, Server, Settings2, ShieldCheck, Store, Unplug } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PageHeader, Section } from "@/components/common/page-header";
import { RelativeTime } from "@/components/common/relative-time";
import { CardGridSkeleton, EmptyState, ErrorState } from "@/components/common/states";
import { INTEGRATION_STATUS_LABELS, IntegrationStatusBadge, Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { errorMessage } from "@/lib/api/errors";
import type { CatalogItem, Connection, IntegrationCategory, IntegrationStatus } from "@/lib/api/types";
import { humanize } from "@/lib/format";
import { useCatalog, useConnections, useDisconnectApp, useStartConnect } from "@/lib/queries";
import { AppIcon } from "./app-icon";
import { ConnectionSheet } from "./connection-sheet";
import { TokenConnectDialog } from "./token-connect-dialog";

const CATEGORIES: { value: IntegrationCategory | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "communication", label: "Communication" },
  { value: "developer", label: "Developer" },
  { value: "productivity", label: "Productivity" },
  { value: "marketing", label: "Marketing" },
  { value: "data", label: "Data & infra" },
  { value: "business", label: "Business" },
  { value: "custom", label: "Custom" },
];

const AUTH_LABELS: Record<string, string> = {
  oauth2: "Sign in with the app",
  oauth: "OAuth",
  api_key: "Bot / API token",
  bearer: "Bearer token",
  connection_string: "Connection string",
  none: "No auth",
  mcp: "Via MCP server",
};

const CONNECT_ERRORS: Record<string, string> = {
  oauth_denied: "You cancelled the sign-in, so nothing was connected.",
  oauth_state_invalid: "The sign-in expired or was opened in a different browser. Please try connecting again.",
  oauth_exchange_failed: "The app didn't accept the sign-in. Please try again.",
  missing_permissions: "Some permissions weren't granted. Connect again and allow all the requested access.",
  plan_limit: "You've reached your plan's limit of connected apps. Disconnect one or upgrade your plan.",
  connector_not_configured: "This app isn't set up on this server yet. Ask your administrator.",
  forbidden: "You don't have permission to connect apps in this workspace.",
  identity_failed: "We couldn't confirm which account you signed in with. Please try again.",
};

/** Announces the outcome of an OAuth round-trip (?connected=… / ?connect_error=…) once, then cleans the URL. */
function useConnectOutcome(names: Record<string, string>, ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const error = params.get("connect_error");
    if (!connected && !error) return;
    const key = connected ?? params.get("connector") ?? "";
    const app = names[key] ?? humanize(key || "app");
    if (connected) {
      toast.success(`${app} connected`, { description: "Open it under “Your connected apps” to run its actions." });
    } else {
      toast.error(`Couldn't connect ${app}`, {
        description: CONNECT_ERRORS[error ?? ""] ?? `The app reported “${error}”. Please try again.`,
        duration: 12_000,
      });
    }
    window.history.replaceState(null, "", window.location.pathname);
  }, [names, ready]);
}

export function ApplicationsPage() {
  const { workspaceId, workspace, can } = useWorkspaceContext();
  const catalog = useCatalog("all", "");
  const connections = useConnections(workspaceId);
  const [managing, setManaging] = useState<Connection | null>(null);
  const [tokenApp, setTokenApp] = useState<CatalogItem | null>(null);

  const all = useMemo(() => catalog.data ?? [], [catalog.data]);
  const priority = all.filter((i) => i.priority);
  const names = useMemo(() => Object.fromEntries(all.map((i) => [i.key, i.name])), [all]);
  useConnectOutcome(names, catalog.isSuccess);
  const mine = (connections.data ?? []).filter((c) => c.is_mine);
  const teammates = (connections.data ?? []).filter((c) => !c.is_mine);
  // Keep the sheet in sync with refreshed data (status, counts).
  const managed = managing ? (connections.data ?? []).find((c) => c.id === managing.id) ?? managing : null;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Applications"
        description="Connect your own accounts. You sign in on each app's own website. OmniDesk never sees your passwords, and only you can use what you connect."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={`/w/${workspaceId}/mcp-marketplace`}>
                <Store /> MCP Marketplace
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/w/${workspaceId}/mcp-servers`}>
                <Server /> Custom MCP servers
              </Link>
            </Button>
          </>
        }
      />

      {mine.length > 0 && (
        <Section title="Your connected apps" description="Open an app to see and run its actions, or decide which ones need your confirmation.">
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {mine.map((c) => (
              <MyConnectionCard
                key={c.id}
                connection={c}
                item={all.find((i) => i.key === c.connector_key)}
                onManage={() => setManaging(c)}
                onReconnectToken={(item) => setTokenApp(item)}
              />
            ))}
          </ul>
        </Section>
      )}

      <Section
        title="Priority apps"
        description="Connect the apps you use every day. Each one is connected separately, with only the access it needs."
      >
        {catalog.isPending ? (
          <CardGridSkeleton count={7} />
        ) : catalog.isError ? (
          <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {priority.map((item) => (
              <PriorityAppCard
                key={item.key}
                item={item}
                connected={mine.filter((c) => c.connector_key === item.key)}
                canConnect={can("integrations.connect")}
                showSetupHint={can("integrations.manage")}
                onToken={() => setTokenApp(item)}
                onManage={(c) => setManaging(c)}
              />
            ))}
          </ul>
        )}
      </Section>

      {workspace.type === "team" && teammates.length > 0 && (
        <Section
          title="Connected by teammates"
          description="Each person's apps stay private to them. You can see who connected what, but not use it."
        >
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {teammates.map((c) => (
              <TeammateConnectionCard key={c.id} connection={c} canRemove={can("integrations.manage")} />
            ))}
          </ul>
        </Section>
      )}

      <MoreIntegrations items={all.filter((i) => !i.priority)} loading={catalog.isPending} workspaceId={workspaceId} />

      <ConnectionSheet connection={managed} open={managed !== null} onOpenChange={(open) => !open && setManaging(null)} />
      <TokenConnectDialog item={tokenApp} open={tokenApp !== null} onOpenChange={(open) => !open && setTokenApp(null)} />
    </div>
  );
}

function ConnectButton({
  item,
  canConnect,
  onToken,
  label = "Connect",
  variant = "default",
}: {
  item: CatalogItem;
  canConnect: boolean;
  onToken: () => void;
  label?: string;
  variant?: "default" | "outline" | "ghost";
}) {
  const { workspaceId } = useWorkspaceContext();
  const start = useStartConnect(workspaceId);
  const viaToken = item.auth_type === "api_key";
  const disabled = !canConnect || !item.connectable || start.isPending;
  const button = (
    <Button
      size="sm"
      variant={variant}
      disabled={disabled}
      onClick={() =>
        viaToken
          ? onToken()
          : start.mutate(item.key, { onError: (error) => toast.error(errorMessage(error)) })
      }
    >
      {start.isPending ? <Spinner /> : label === "Connect" ? <Plug /> : <Plus />} {start.isPending ? "Opening…" : label}
    </Button>
  );
  if (canConnect && item.connectable) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>{button}</span>
      </TooltipTrigger>
      <TooltipContent>
        {!canConnect ? "Viewers can't connect apps." : "Not set up on this server yet."}
      </TooltipContent>
    </Tooltip>
  );
}

function PriorityAppCard({
  item,
  connected,
  canConnect,
  showSetupHint,
  onToken,
  onManage,
}: {
  item: CatalogItem;
  connected: Connection[];
  canConnect: boolean;
  showSetupHint: boolean;
  onToken: () => void;
  onManage: (c: Connection) => void;
}) {
  return (
    <li className="flex flex-col rounded-xl border bg-card p-4 transition-shadow hover:shadow-sm">
      <div className="flex items-start gap-3">
        <AppIcon appKey={item.key} name={item.name} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{item.name}</h3>
            {connected.length > 0 && <Pill tone="success">Connected</Pill>}
          </div>
          <p className="text-xs text-muted-foreground">{AUTH_LABELS[item.auth_type] ?? humanize(item.auth_type)}</p>
        </div>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{item.description}</p>
      <div className="mt-3 flex flex-wrap gap-1">
        {item.capabilities.map((capability) => (
          <Pill key={capability}>{humanize(capability)}</Pill>
        ))}
      </div>
      {item.status_note && <p className="mt-3 text-xs text-muted-foreground">{item.status_note}</p>}
      {!item.connectable && (
        <p className="mt-3 rounded-md border border-warning/30 bg-warning/5 p-2 text-xs">
          <span className="font-medium">Setup needed.</span>{" "}
          {showSetupHint && item.setup_hint
            ? item.setup_hint
            : "An administrator has to add this app's credentials to the server first."}
        </p>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
        {connected.length === 0 ? (
          <ConnectButton item={item} canConnect={canConnect} onToken={onToken} />
        ) : (
          <>
            {connected.map((c) => (
              <Button key={c.id} size="sm" variant="outline" onClick={() => onManage(c)} className="max-w-full">
                <Settings2 /> <span className="truncate">{c.account_label}</span>
              </Button>
            ))}
            <ConnectButton item={item} canConnect={canConnect} onToken={onToken} label="Add account" variant="ghost" />
          </>
        )}
        {item.docs_url && (
          <Button size="sm" variant="ghost" asChild className="ml-auto">
            <a href={item.docs_url} target="_blank" rel="noopener noreferrer" aria-label={`${item.name} API docs`}>
              <ExternalLink />
            </a>
          </Button>
        )}
      </div>
    </li>
  );
}

function MyConnectionCard({
  connection,
  item,
  onManage,
  onReconnectToken,
}: {
  connection: Connection;
  item: CatalogItem | undefined;
  onManage: () => void;
  onReconnectToken: (item: CatalogItem) => void;
}) {
  const { workspaceId } = useWorkspaceContext();
  const disconnect = useDisconnectApp(workspaceId);
  const [confirming, setConfirming] = useState(false);
  const expired = connection.status === "expired";
  return (
    <li className="flex flex-col rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <AppIcon appKey={connection.connector_key} name={connection.connector_name} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{connection.connector_name}</h3>
            <Pill tone={expired ? "danger" : "success"}>{expired ? "Reconnect needed" : "Active"}</Pill>
          </div>
          <p className="truncate text-sm text-muted-foreground">{connection.account_label}</p>
        </div>
      </div>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="size-3.5" aria-hidden /> {connection.enabled_tool_count} of {connection.tool_count} actions on ·
        last used <RelativeTime value={connection.last_used_at} />
      </p>
      {expired && connection.last_error && <p className="mt-2 text-xs text-danger">{connection.last_error}</p>}
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        {expired && item ? (
          <ConnectButton item={item} canConnect onToken={() => onReconnectToken(item)} label="Reconnect" />
        ) : (
          <Button size="sm" onClick={onManage}>
            Open <ArrowRight />
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>
          <Unplug /> Disconnect
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Disconnect ${connection.connector_name}?`}
        description={`OmniDesk will revoke its access to ${connection.account_label} and delete the saved credentials. Your execution history stays.`}
        confirmLabel="Disconnect"
        destructive
        pending={disconnect.isPending}
        onConfirm={() =>
          disconnect.mutate(connection.id, {
            onSuccess: () => {
              toast.success(`${connection.connector_name} disconnected`);
              setConfirming(false);
            },
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </li>
  );
}

function TeammateConnectionCard({ connection, canRemove }: { connection: Connection; canRemove: boolean }) {
  const { workspaceId } = useWorkspaceContext();
  const disconnect = useDisconnectApp(workspaceId);
  const [confirming, setConfirming] = useState(false);
  const owner = connection.owner?.full_name ?? "A former member";
  return (
    <li className="flex items-center gap-3 rounded-xl border bg-card p-4">
      <AppIcon appKey={connection.connector_key} name={connection.connector_name} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{connection.connector_name}</p>
        <p className="truncate text-sm text-muted-foreground">Connected by {owner}</p>
      </div>
      {canRemove && (
        <>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} aria-label={`Remove ${owner}'s ${connection.connector_name}`}>
            <Unplug />
          </Button>
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={`Remove ${owner}'s ${connection.connector_name}?`}
            description="Their access token is revoked and deleted from this workspace. They can connect again later."
            confirmLabel="Remove"
            destructive
            pending={disconnect.isPending}
            onConfirm={() =>
              disconnect.mutate(connection.id, {
                onSuccess: () => {
                  toast.success("Connection removed");
                  setConfirming(false);
                },
                onError: (error) => toast.error(errorMessage(error)),
              })
            }
          />
        </>
      )}
    </li>
  );
}

function MoreIntegrations({ items, loading, workspaceId }: { items: CatalogItem[]; loading: boolean; workspaceId: string }) {
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim().toLowerCase());
  const [status, setStatus] = useState<IntegrationStatus | "all">("all");
  const filtered = items.filter(
    (i) =>
      (category === "all" || i.category === category) &&
      (status === "all" || i.status === status) &&
      (!q || i.name.toLowerCase().includes(q) || i.description.toLowerCase().includes(q)),
  );

  return (
    <Section
      title="More integrations"
      description="Coming next. Anything that speaks MCP can already be connected through a custom MCP server."
    >
      <div className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search integrations"
              aria-label="Search integrations"
              className="pl-8"
            />
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={status}
            onValueChange={(v) => v && setStatus(v as IntegrationStatus | "all")}
            aria-label="Filter by availability"
            className="flex-wrap"
          >
            <ToggleGroupItem value="all">Any status</ToggleGroupItem>
            {(Object.keys(INTEGRATION_STATUS_LABELS) as IntegrationStatus[]).map((key) => (
              <ToggleGroupItem key={key} value={key}>
                {INTEGRATION_STATUS_LABELS[key].label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Categories">
          {CATEGORIES.map((c) => (
            <Button
              key={c.value}
              role="tab"
              aria-selected={category === c.value}
              size="sm"
              variant={category === c.value ? "secondary" : "ghost"}
              onClick={() => setCategory(c.value)}
            >
              {c.label}
            </Button>
          ))}
        </div>
      </div>
      {loading ? (
        <CardGridSkeleton />
      ) : filtered.length === 0 ? (
        <EmptyState icon={Blocks} title="No integrations match" description="Try a different search, category or status filter." />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((item) => (
            <IntegrationCard key={item.key} item={item} workspaceId={workspaceId} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function IntegrationCard({ item, workspaceId }: { item: CatalogItem; workspaceId: string }) {
  const viaMcp = item.connect_via === "mcp" && item.status === "available";
  return (
    <li className="flex flex-col rounded-lg border bg-card p-4">
      <div className="flex items-start gap-3">
        <AppIcon appKey={item.key} name={item.name} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-medium">{item.name}</h3>
            <IntegrationStatusBadge status={item.status} />
          </div>
          <p className="text-xs text-muted-foreground">
            {humanize(item.category)} · {AUTH_LABELS[item.auth_type] ?? humanize(item.auth_type)}
          </p>
        </div>
      </div>
      <p className="mt-3 line-clamp-3 text-sm text-muted-foreground">{item.description}</p>
      {item.status_note && <p className="mt-3 text-xs text-muted-foreground">{item.status_note}</p>}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
        {viaMcp ? (
          <>
            <Button size="sm" asChild>
              <Link href={`/w/${workspaceId}/mcp-marketplace`}>
                Browse marketplace <ArrowRight />
              </Link>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link href={`/w/${workspaceId}/mcp-servers`}>Add your own</Link>
            </Button>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">Not connectable natively yet</span>
        )}
        {item.docs_url && (
          <Button size="sm" variant="ghost" asChild>
            <a href={item.docs_url} target="_blank" rel="noopener noreferrer">
              Docs <ExternalLink />
            </a>
          </Button>
        )}
      </div>
    </li>
  );
}
