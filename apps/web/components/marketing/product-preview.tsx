"use client";

import { AnimatePresence, motion } from "motion/react";
import { Check, Clock, LayoutDashboard, Server, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { AnnotationBadges, ExecutionStatusBadge, Pill, ServerStatusPill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { ExecutionStatus, McpServerStatus, ToolAnnotations } from "@/lib/api/types";
import { cn } from "@/lib/utils";

/*
 * Illustrative, self-contained preview built from the real UI components.
 * All values below are sample data for demonstration only — nothing here
 * is fetched from, or claims to represent, a real account.
 */

const TABS = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "servers", label: "MCP servers", icon: Server },
  { key: "approvals", label: "Approvals", icon: ShieldCheck },
] as const;

type TabKey = (typeof TABS)[number]["key"];

const SAMPLE_SERVERS: { name: string; url: string; status: McpServerStatus; tools: number; enabled: number }[] = [
  { name: "Internal docs", url: "https://mcp.docs.example.com/mcp", status: "healthy", tools: 6, enabled: 4 },
  { name: "Issue tracker", url: "https://tracker.example.com/mcp", status: "healthy", tools: 12, enabled: 5 },
  { name: "Analytics warehouse", url: "https://mcp.data.example.com/mcp", status: "degraded", tools: 3, enabled: 1 },
];

const SAMPLE_TOOLS: { name: string; annotations: ToolAnnotations; enabled: boolean }[] = [
  { name: "issue_tracker__search_issues", annotations: { read_only_hint: true, idempotent_hint: true }, enabled: true },
  { name: "issue_tracker__create_issue", annotations: { read_only_hint: false, open_world_hint: true }, enabled: true },
  { name: "issue_tracker__delete_issue", annotations: { destructive_hint: true }, enabled: false },
];

export function ProductPreview() {
  const [tab, setTab] = useState<TabKey>("overview");
  const [tools, setTools] = useState(SAMPLE_TOOLS);
  const [approval, setApproval] = useState<ExecutionStatus>("pending_approval");

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b bg-muted/40 px-3 py-2">
        <div className="flex items-center gap-1.5" aria-hidden>
          <span className="size-2.5 rounded-full bg-muted-foreground/25" />
          <span className="size-2.5 rounded-full bg-muted-foreground/25" />
          <span className="size-2.5 rounded-full bg-muted-foreground/25" />
        </div>
        <Pill tone="neutral">Illustrative preview · sample data</Pill>
      </div>
      <div className="grid md:grid-cols-[180px_1fr]">
        <div role="tablist" aria-label="Preview sections" className="flex gap-1 border-b p-2 md:flex-col md:border-r md:border-b-0">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              type="button"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                "flex flex-1 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors md:flex-none",
                tab === t.key ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60",
              )}
            >
              <t.icon className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{t.label}</span>
            </button>
          ))}
        </div>
        <div className="min-h-[300px] p-4" role="tabpanel">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.15 }}
            >
              {tab === "overview" && (
                <div className="space-y-4">
                  <div>
                    <p className="text-sm font-medium">Good morning</p>
                    <p className="text-xs text-muted-foreground">Here&apos;s what your workspace is connected to.</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                    {[
                      ["MCP servers", "3", "2 healthy"],
                      ["Tools enabled", "10", "of 21"],
                      ["Executions · 24h", "48", "1 failed"],
                      ["Pending approvals", "1", "needs review"],
                    ].map(([label, value, hint]) => (
                      <div key={label} className="rounded-lg border p-3">
                        <p className="text-[11px] text-muted-foreground">{label}</p>
                        <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
                        <p className="text-[11px] text-muted-foreground">{hint}</p>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-lg border">
                    {[
                      ["issue_tracker__search_issues", "succeeded"],
                      ["internal_docs__lookup_page", "succeeded"],
                      ["issue_tracker__create_issue", "pending_approval"],
                    ].map(([name, status]) => (
                      <div key={name} className="flex items-center justify-between gap-2 border-b px-3 py-2 last:border-b-0">
                        <span className="truncate font-mono text-xs">{name}</span>
                        <ExecutionStatusBadge status={status as ExecutionStatus} />
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {tab === "servers" && (
                <div className="space-y-3">
                  {SAMPLE_SERVERS.map((s) => (
                    <div key={s.name} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{s.name}</p>
                        <p className="truncate font-mono text-[11px] text-muted-foreground">{s.url}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {s.enabled}/{s.tools} tools
                        </span>
                        <ServerStatusPill status={s.status} />
                      </div>
                    </div>
                  ))}
                  <div className="rounded-lg border">
                    {tools.map((t, i) => (
                      <div key={t.name} className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 last:border-b-0">
                        <div className="min-w-0 space-y-1">
                          <p className="truncate font-mono text-xs">{t.name}</p>
                          <AnnotationBadges annotations={t.annotations} />
                        </div>
                        <Switch
                          checked={t.enabled}
                          aria-label={`Enable ${t.name}`}
                          onCheckedChange={(checked) =>
                            setTools((prev) => prev.map((x, j) => (j === i ? { ...x, enabled: checked } : x)))
                          }
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {tab === "approvals" && (
                <div className="space-y-3">
                  <div className="rounded-lg border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Clock className="size-4 text-warning" aria-hidden />
                        <p className="font-mono text-xs">issue_tracker__create_issue</p>
                      </div>
                      <ExecutionStatusBadge status={approval} />
                    </div>
                    <pre className="mt-3 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px]">
                      {JSON.stringify({ title: "Checkout fails on Safari", labels: ["bug"] }, null, 2)}
                    </pre>
                    <p className="mt-2 text-xs text-muted-foreground">
                      Policy: <span className="font-medium text-foreground">Require approval</span> — this tool writes to
                      an external system.
                    </p>
                    {approval === "pending_approval" ? (
                      <div className="mt-3 flex gap-2">
                        <Button size="sm" onClick={() => setApproval("succeeded")}>
                          <Check /> Approve & run
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setApproval("rejected")}>
                          <X /> Reject
                        </Button>
                      </div>
                    ) : (
                      <Button size="sm" variant="ghost" className="mt-3" onClick={() => setApproval("pending_approval")}>
                        Reset demo
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
