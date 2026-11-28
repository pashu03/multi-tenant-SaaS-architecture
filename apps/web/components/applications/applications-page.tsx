"use client";

import { ArrowRight, Blocks, ExternalLink, Search, Server } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useMemo, useState } from "react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { PageHeader } from "@/components/common/page-header";
import { CardGridSkeleton, EmptyState, ErrorState } from "@/components/common/states";
import { INTEGRATION_STATUS_LABELS, IntegrationStatusBadge, Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { CatalogItem, IntegrationCategory, IntegrationStatus } from "@/lib/api/types";
import { humanize } from "@/lib/format";
import { useCatalog } from "@/lib/queries";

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
  oauth2: "OAuth 2.0",
  oauth: "OAuth",
  api_key: "API key",
  bearer: "Bearer token",
  basic: "Basic auth",
  connection_string: "Connection string",
  none: "No auth",
  mcp: "Via MCP server",
};

function Monogram({ name }: { name: string }) {
  const letters = name
    .split(/[\s-]+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted text-xs font-semibold text-muted-foreground">
      {letters}
    </span>
  );
}

export function ApplicationsPage() {
  const { workspaceId } = useWorkspaceContext();
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query.trim());
  const [status, setStatus] = useState<IntegrationStatus | "all">("all");
  const catalog = useCatalog(category, deferredQuery);

  const items = useMemo(
    () => (catalog.data ?? []).filter((item) => status === "all" || item.status === status),
    [catalog.data, status],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Applications"
        description="The integration catalog with each connector's real availability. Anything that speaks MCP can be connected today through a custom MCP server."
        actions={
          <Button asChild variant="outline">
            <Link href={`/w/${workspaceId}/mcp-servers`}>
              <Server /> Custom MCP servers
            </Link>
          </Button>
        }
      />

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

      {catalog.isPending ? (
        <CardGridSkeleton />
      ) : catalog.isError ? (
        <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={Blocks} title="No integrations match" description="Try a different search, category or status filter." />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <IntegrationCard key={item.key} item={item} workspaceId={workspaceId} />
          ))}
        </ul>
      )}
    </div>
  );
}

function IntegrationCard({ item, workspaceId }: { item: CatalogItem; workspaceId: string }) {
  const viaMcp = item.connect_via === "mcp";
  const available = item.status === "available";
  return (
    <li className="flex flex-col rounded-lg border bg-card p-4">
      <div className="flex items-start gap-3">
        <Monogram name={item.name} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate font-medium">{item.name}</h2>
            <IntegrationStatusBadge status={item.status} />
          </div>
          <p className="text-xs text-muted-foreground">
            {humanize(item.category)} · {AUTH_LABELS[item.auth_type] ?? humanize(item.auth_type)}
          </p>
        </div>
      </div>
      <p className="mt-3 line-clamp-3 text-sm text-muted-foreground">{item.description}</p>
      {item.capabilities.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1">
          {item.capabilities.slice(0, 5).map((capability) => (
            <Pill key={capability}>{humanize(capability)}</Pill>
          ))}
          {item.capabilities.length > 5 && <Pill>+{item.capabilities.length - 5}</Pill>}
        </div>
      )}
      {item.status_note && <p className="mt-3 text-xs text-muted-foreground">{item.status_note}</p>}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
        {viaMcp && available ? (
          <Button size="sm" asChild>
            <Link href={`/w/${workspaceId}/mcp-servers`}>
              Connect via MCP <ArrowRight />
            </Link>
          </Button>
        ) : available ? (
          <Button size="sm" variant="outline" disabled title="Native connections arrive with the Phase 3 connector framework">
            Connect · Phase 3
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">Not connectable yet</span>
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
