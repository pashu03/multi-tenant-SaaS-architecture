"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AppWindow,
  ArrowRight,
  Bot,
  BookOpen,
  Clock,
  ExternalLink,
  History,
  type LucideIcon,
  MessageSquare,
  Search,
  Sparkles,
  Trash2,
  Workflow,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Highlight, MATCH_LABELS } from "@/components/knowledge/knowledge-shared";
import { PageHeader } from "@/components/common/page-header";
import { RelativeTime } from "@/components/common/relative-time";
import { EmptyState, ErrorState } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { mcpApi } from "@/lib/api/endpoints";
import type { UniversalResults, UniversalType } from "@/lib/api/types";
import { useClearSearchHistory, useSearchHistory, useUniversalSearch } from "@/lib/knowledge-queries";
import { qk } from "@/lib/queries";

const TYPES: { key: UniversalType; label: string; icon: LucideIcon }[] = [
  { key: "knowledge", label: "Documents", icon: BookOpen },
  { key: "conversations", label: "Conversations", icon: MessageSquare },
  { key: "agents", label: "Agents", icon: Bot },
  { key: "workflows", label: "Workflows", icon: Workflow },
  { key: "tools", label: "Tools", icon: Wrench },
];
const ALL_TYPES = TYPES.map((t) => t.key);

function parseTypes(raw: string | null): UniversalType[] {
  if (!raw) return [];
  return raw.split(",").filter((t): t is UniversalType => (ALL_TYPES as string[]).includes(t));
}

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(handle);
  }, [value, delay]);
  return debounced;
}

export function SearchPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { workspaceId } = useWorkspaceContext();
  const [input, setInput] = useState(params.get("q") ?? "");
  const [types, setTypes] = useState<UniversalType[]>(parseTypes(params.get("types")));
  const [apps, setApps] = useState(params.get("apps") === "true");
  const q = useDebounced(input.trim(), 300);

  // Keep the URL shareable without adding history entries for every keystroke.
  useEffect(() => {
    const next = new URLSearchParams();
    if (q) next.set("q", q);
    if (types.length) next.set("types", types.join(","));
    if (apps) next.set("apps", "true");
    const qs = next.toString();
    if (qs !== params.toString()) router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [q, types, apps, pathname, router, params]);

  const results = useUniversalSearch(workspaceId, q, types, apps);
  const searching = q.length >= 2;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Universal Search"
        description="One search across your documents, conversations, agents, workflows and tools — and, if you like, your connected Gmail and Drive. Results only include what you're allowed to see."
      />
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Search everything…"
            aria-label="Search everything"
            className="h-11 pl-10 text-base"
          />
        </div>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <ToggleGroup
            type="multiple"
            variant="outline"
            size="sm"
            value={types}
            onValueChange={(value) => setTypes(value as UniversalType[])}
            aria-label="Filter result types (none selected means all)"
            className="flex-wrap justify-start"
          >
            {TYPES.map((t) => (
              <ToggleGroupItem key={t.key} value={t.key} className="px-3" aria-label={t.label}>
                <t.icon /> {t.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={apps} onCheckedChange={setApps} aria-label="Search connected apps (Gmail, Drive)" />
            Search connected apps (Gmail, Drive)
          </label>
        </div>
      </div>

      {!searching ? (
        <RecentSearches onPick={setInput} />
      ) : results.isPending ? (
        <ResultsSkeleton />
      ) : results.isError ? (
        <ErrorState error={results.error} onRetry={() => results.refetch()} />
      ) : (
        <Results data={results.data} query={q} stale={results.isPlaceholderData} />
      )}
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div className="space-y-6" aria-label="Searching" role="status">
      {[0, 1].map((i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ))}
    </div>
  );
}

function RecentSearches({ onPick }: { onPick: (q: string) => void }) {
  const { workspaceId } = useWorkspaceContext();
  const history = useSearchHistory(workspaceId);
  const clear = useClearSearchHistory(workspaceId);
  if (history.isPending) return <Skeleton className="h-24 w-full" />;
  if (history.isError || history.data.length === 0) {
    return (
      <EmptyState
        icon={Search}
        title="Search across your workspace"
        description="Type at least two characters. Documents match by keyword and, when AI processing is on, by meaning."
      />
    );
  }
  return (
    <section aria-label="Recent searches" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <History className="size-4" aria-hidden /> Recent searches
        </h2>
        <Button size="sm" variant="ghost" onClick={() => clear.mutate()} disabled={clear.isPending}>
          <Trash2 /> Clear
        </Button>
      </div>
      <ul className="divide-y rounded-lg border">
        {history.data.map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              onClick={() => onPick(entry.query)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/40"
            >
              {entry.kind === "ask" ? (
                <Sparkles className="size-4 shrink-0 text-muted-foreground" aria-label="Question" />
              ) : (
                <Clock className="size-4 shrink-0 text-muted-foreground" aria-label="Search" />
              )}
              <span className="min-w-0 flex-1 truncate">{entry.query}</span>
              <RelativeTime value={entry.created_at} className="shrink-0 text-xs text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Group({ title, icon: Icon, count, children }: { title: string; icon: LucideIcon; count: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <Icon className="size-4 text-muted-foreground" aria-hidden /> {title}
        <span className="font-normal text-muted-foreground">({count})</span>
      </h2>
      <ul className="divide-y rounded-lg border">{children}</ul>
    </section>
  );
}

function ResultLink({ href, external, children }: { href: string; external?: boolean; children: ReactNode }) {
  const className = "block px-3 py-2.5 transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none";
  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}

function Results({ data, query, stale }: { data: UniversalResults; query: string; stale: boolean }) {
  const { workspaceId } = useWorkspaceContext();
  const base = `/w/${workspaceId}`;
  const toolIds = data.tools.map((t) => t.id);
  const mcpTools = useQuery({
    queryKey: qk.tools(workspaceId),
    queryFn: () => mcpApi.tools(workspaceId),
    enabled: toolIds.length > 0,
    retry: false,
  });
  const serverByTool = useMemo(
    () => new Map((mcpTools.data ?? []).map((t) => [t.id, t.server_id])),
    [mcpTools.data],
  );
  const apps = data.apps ?? [];
  const total =
    data.knowledge.length + data.conversations.length + data.agents.length + data.workflows.length + data.tools.length +
    apps.reduce((n, a) => n + a.items.length, 0);

  return (
    <div className={stale ? "space-y-6 opacity-70 transition-opacity" : "space-y-6"} aria-busy={stale}>
      {total === 0 && apps.every((a) => a.status === "ok") && (
        <EmptyState icon={Search} title={`No results for “${query}”`} description="Try other words, or remove filters." />
      )}

      {data.knowledge.length > 0 && (
        <Group title="Documents" icon={BookOpen} count={data.knowledge.length}>
          {data.knowledge.map((hit) => (
            <li key={hit.chunk_id}>
              <ResultLink href={`${base}/knowledge?doc=${encodeURIComponent(hit.document_id)}`}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium">{hit.document_title}</span>
                  {hit.location && <span className="text-xs text-muted-foreground">{hit.location}</span>}
                  <Pill tone={hit.match === "keyword" ? "neutral" : "brand"}>{MATCH_LABELS[hit.match]}</Pill>
                </div>
                <Highlight text={hit.snippet} query={query} className="mt-1 line-clamp-2 block text-sm text-muted-foreground" />
              </ResultLink>
            </li>
          ))}
        </Group>
      )}

      {data.conversations.length > 0 && (
        <Group title="Conversations" icon={MessageSquare} count={data.conversations.length}>
          {data.conversations.map((c) => (
            <li key={c.id}>
              <ResultLink href={`${base}/assistant?c=${encodeURIComponent(c.id)}`}>
                <div className="flex items-center justify-between gap-2">
                  <Highlight text={c.title} query={query} className="truncate font-medium" />
                  <RelativeTime value={c.updated_at} className="shrink-0 text-xs text-muted-foreground" />
                </div>
                {c.snippet && (
                  <Highlight text={c.snippet} query={query} className="mt-1 line-clamp-2 block text-sm text-muted-foreground" />
                )}
              </ResultLink>
            </li>
          ))}
        </Group>
      )}

      {data.agents.length > 0 && (
        <Group title="Agents" icon={Bot} count={data.agents.length}>
          {data.agents.map((a) => (
            <li key={a.id}>
              <ResultLink href={`${base}/agents/${encodeURIComponent(a.id)}`}>
                <Highlight text={a.name} query={query} className="font-medium" />
                {a.description && (
                  <Highlight text={a.description} query={query} className="mt-1 line-clamp-2 block text-sm text-muted-foreground" />
                )}
              </ResultLink>
            </li>
          ))}
        </Group>
      )}

      {data.workflows.length > 0 && (
        <Group title="Workflows" icon={Workflow} count={data.workflows.length}>
          {data.workflows.map((w) => (
            <li key={w.id}>
              <ResultLink href={`${base}/workflows/${encodeURIComponent(w.id)}`}>
                <div className="flex items-center gap-2">
                  <Highlight text={w.name} query={query} className="font-medium" />
                  <Pill tone={w.enabled ? "success" : "neutral"}>{w.enabled ? "On" : "Off"}</Pill>
                </div>
                {w.description && (
                  <Highlight text={w.description} query={query} className="mt-1 line-clamp-2 block text-sm text-muted-foreground" />
                )}
              </ResultLink>
            </li>
          ))}
        </Group>
      )}

      {data.tools.length > 0 && (
        <Group title="Tools" icon={Wrench} count={data.tools.length}>
          {data.tools.map((t) => {
            const serverId = serverByTool.get(t.id);
            return (
              <li key={t.id}>
                <ResultLink href={serverId ? `${base}/mcp-servers/${encodeURIComponent(serverId)}` : `${base}/mcp-servers`}>
                  <div className="flex flex-wrap items-center gap-x-2">
                    <Highlight text={t.title ?? t.qualified_name} query={query} className="font-medium" />
                    {t.source && <span className="text-xs text-muted-foreground">{t.source}</span>}
                  </div>
                  <Highlight text={t.qualified_name} query={query} className="mt-0.5 block font-mono text-xs text-muted-foreground" />
                </ResultLink>
              </li>
            );
          })}
        </Group>
      )}

      {apps.map((group) => (
        <section key={group.app} aria-label={`${group.app} results`} className="space-y-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <AppWindow className="size-4 text-muted-foreground" aria-hidden /> {group.app}
            {group.status === "ok" && <span className="font-normal text-muted-foreground">({group.items.length})</span>}
            <Pill tone="neutral">Live from your account</Pill>
          </h2>
          {group.status === "not_connected" ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
              <span>{group.app} isn&apos;t connected, so it wasn&apos;t searched.</span>
              <Button asChild size="sm" variant="outline">
                <Link href={`${base}/applications`}>
                  Connect {group.app} <ArrowRight />
                </Link>
              </Button>
            </div>
          ) : group.status === "error" ? (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm">
              Couldn&apos;t search {group.app}: {group.error ?? "unknown error"}
            </p>
          ) : group.items.length === 0 ? (
            <p className="rounded-lg border p-3 text-sm text-muted-foreground">No matches in {group.app}.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {group.items.map((item, index) => (
                <li key={`${group.app}-${index}`}>
                  {item.url ? (
                    <ResultLink href={item.url} external>
                      <AppItem item={item} query={query} external />
                    </ResultLink>
                  ) : (
                    <div className="px-3 py-2.5">
                      <AppItem item={item} query={query} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

function AppItem({
  item,
  query,
  external = false,
}: {
  item: { title: string; snippet: string | null; date: string | null };
  query: string;
  external?: boolean;
}) {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1">
          <Highlight text={item.title} query={query} className="truncate font-medium" />
          {external && <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden />}
        </span>
        {item.date && <RelativeTime value={item.date} className="shrink-0 text-xs text-muted-foreground" />}
      </div>
      {item.snippet && (
        <Highlight text={item.snippet} query={query} className="mt-1 line-clamp-2 block text-sm text-muted-foreground" />
      )}
    </>
  );
}
