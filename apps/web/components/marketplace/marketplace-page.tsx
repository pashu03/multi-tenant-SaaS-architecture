"use client";

import { ArrowRight, Download, ExternalLink, Search, Server, ShieldCheck, Store } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useDeferredValue, useState } from "react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { AppIcon } from "@/components/applications/app-icon";
import { DisabledReason, usePermissionReason } from "@/components/common/guard";
import { PageHeader } from "@/components/common/page-header";
import { CardGridSkeleton, EmptyState, ErrorState } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { MarketplaceCategory, MarketplaceListing } from "@/lib/api/types";
import { useMarketplace } from "@/lib/marketplace-queries";
import { useMe } from "@/lib/queries";
import { AdminListings } from "./admin-listings";
import { InstallDialog } from "./install-dialog";
import { AUTH_REQUIREMENT, CATEGORY_LABELS, VerificationBadge } from "./verification-badge";

const CATEGORIES: (MarketplaceCategory | "all")[] = [
  "all",
  "developer",
  "docs",
  "search",
  "data",
  "productivity",
  "business",
  "other",
];

export function MarketplacePage() {
  const me = useMe();
  const isAdmin = me.data?.is_platform_admin === true;
  // `?tab=manage` deep-links administrators (e.g. from the Admin panel) to listing management.
  const initialTab = useSearchParams().get("tab") === "manage" ? "manage" : "browse";
  return (
    <div className="space-y-6">
      <PageHeader
        title="MCP Marketplace"
        description="Real, public MCP servers you can add to this workspace in one click. OmniDesk checks each one live and shows exactly what it found."
        actions={<ServersLink />}
      />
      {isAdmin ? (
        <Tabs defaultValue={initialTab} className="space-y-4">
          <TabsList>
            <TabsTrigger value="browse">Browse</TabsTrigger>
            <TabsTrigger value="manage">Manage listings</TabsTrigger>
          </TabsList>
          <TabsContent value="browse">
            <Browse />
          </TabsContent>
          <TabsContent value="manage">
            <AdminListings />
          </TabsContent>
        </Tabs>
      ) : (
        <Browse />
      )}
    </div>
  );
}

function ServersLink() {
  const { workspaceId } = useWorkspaceContext();
  return (
    <Button asChild variant="outline">
      <Link href={`/w/${workspaceId}/mcp-servers`}>
        <Server /> Your MCP servers
      </Link>
    </Button>
  );
}

function Browse() {
  const { workspaceId } = useWorkspaceContext();
  const [category, setCategory] = useState<MarketplaceCategory | "all">("all");
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const listings = useMarketplace(workspaceId, category, q);
  const [installing, setInstalling] = useState<MarketplaceListing | null>(null);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative w-full lg:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search servers, publishers, tags…"
            aria-label="Search the marketplace"
            className="pl-8"
          />
        </div>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={category}
          onValueChange={(value) => value && setCategory(value as MarketplaceCategory | "all")}
          aria-label="Filter by category"
          className="flex-wrap justify-start"
        >
          {CATEGORIES.map((c) => (
            <ToggleGroupItem key={c} value={c} className="px-3">
              {c === "all" ? "All" : CATEGORY_LABELS[c]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {listings.isPending ? (
        <CardGridSkeleton count={6} />
      ) : listings.isError ? (
        <ErrorState error={listings.error} onRetry={() => listings.refetch()} />
      ) : listings.data.length === 0 ? (
        <EmptyState
          icon={Store}
          title={q || category !== "all" ? "No servers match" : "The marketplace is empty"}
          description={
            q || category !== "all"
              ? "Try another search or category."
              : "No servers have been published yet. You can still add any remote MCP server yourself."
          }
          action={
            q || category !== "all" ? (
              <Button
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setCategory("all");
                }}
              >
                Clear filters
              </Button>
            ) : (
              <ServersLink />
            )
          }
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Marketplace servers">
          {listings.data.map((listing) => (
            <ListingCard key={listing.id} listing={listing} onInstall={() => setInstalling(listing)} />
          ))}
        </ul>
      )}

      <div className="flex items-start gap-3 rounded-lg border bg-muted/30 p-4 text-sm">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="space-y-1 text-muted-foreground">
          <p className="font-medium text-foreground">Installed servers follow your workspace&apos;s rules</p>
          <p>
            Installing adds a normal MCP server: credentials are encrypted, connections are checked against private
            networks, every tool starts disabled, and actions that change things can require approval.
          </p>
        </div>
      </div>

      <InstallDialog
        listing={installing}
        open={installing !== null}
        onOpenChange={(open) => !open && setInstalling(null)}
      />
    </div>
  );
}

function installBlockReason(listing: MarketplaceListing): string | null {
  if (listing.installable) return null;
  if (listing.auth_type === "oauth") return "This server needs OAuth sign-in, which OmniDesk doesn't support for MCP yet.";
  if (listing.verification.status === "failed") return "OmniDesk couldn't reach this server at the last check.";
  return "This server can't be installed right now.";
}

function ListingCard({ listing, onInstall }: { listing: MarketplaceListing; onInstall: () => void }) {
  const { workspaceId } = useWorkspaceContext();
  const permissionReason = usePermissionReason("mcp.manage");
  const blockReason = installBlockReason(listing);
  const reason = blockReason ?? permissionReason;
  const titleId = `listing-${listing.id}`;

  return (
    <li className="flex flex-col rounded-lg border bg-card p-4" aria-labelledby={titleId}>
      <div className="flex items-start gap-3">
        <AppIcon appKey={listing.slug} name={listing.name} />
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="truncate font-medium">
            {listing.name}
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {listing.publisher} · {CATEGORY_LABELS[listing.category] ?? listing.category}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <VerificationBadge listing={listing} />
        <Pill tone={listing.auth_type === "none" ? "info" : listing.auth_type === "oauth" ? "neutral" : "warning"}>
          {AUTH_REQUIREMENT[listing.auth_type]}
        </Pill>
      </div>
      <p className="mt-3 line-clamp-3 text-sm text-muted-foreground">{listing.description}</p>
      {listing.tags.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1" aria-label="Tags">
          {listing.tags.slice(0, 6).map((tag) => (
            <li key={tag} className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
              {tag}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
        {listing.installed_server_id ? (
          <>
            <Pill tone="success">Installed</Pill>
            <Button size="sm" variant="outline" asChild>
              <Link href={`/w/${workspaceId}/mcp-servers/${listing.installed_server_id}`}>
                Open <ArrowRight />
              </Link>
            </Button>
          </>
        ) : (
          <DisabledReason reason={reason}>
            <Button size="sm" onClick={onInstall} disabled={Boolean(reason)} aria-label={`Install ${listing.name}`}>
              <Download /> {listing.auth_type === "oauth" ? "Coming soon" : "Install"}
            </Button>
          </DisabledReason>
        )}
        {listing.docs_url && (
          <Button size="sm" variant="ghost" asChild>
            <a href={listing.docs_url} target="_blank" rel="noopener noreferrer">
              Docs <ExternalLink />
            </a>
          </Button>
        )}
      </div>
    </li>
  );
}
