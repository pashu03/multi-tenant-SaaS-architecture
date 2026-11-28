"use client";

import { Check, CreditCard, Lock } from "lucide-react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { PageHeader, Section } from "@/components/common/page-header";
import { CardGridSkeleton, EmptyState, ErrorState } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { formatPrice } from "@/lib/format";
import { featureLabel, formatLimit, limitLabel, orderedLimits } from "@/lib/plans";
import { usePlans } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** Maps plan limit keys to the usage counters reported on WorkspaceDetail.usage. */
const USAGE_KEYS: Record<string, string> = {
  mcp_servers: "mcp_servers",
  members_per_workspace: "members",
  connected_apps: "connected_apps",
  tool_executions_daily: "tool_executions_today",
};

export function BillingPage() {
  const { workspace, can } = useWorkspaceContext();
  const plans = usePlans();

  if (!can("billing.read")) {
    return (
      <div className="space-y-6">
        <PageHeader title="Billing & Subscription" />
        <EmptyState icon={Lock} title="Owners and admins only" description="Ask a workspace owner about this workspace's plan." />
      </div>
    );
  }

  const limits = orderedLimits(workspace.limits);

  return (
    <div className="space-y-8">
      <PageHeader title="Billing & Subscription" description="Your plan, its limits and what this workspace currently uses." />

      <div className="flex items-start gap-3 rounded-lg border border-info/30 bg-info/5 p-4 text-sm">
        <CreditCard className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
        <p>
          Paid checkout, invoices and plan changes arrive in <span className="font-medium">Phase 7</span> (Stripe). Until
          then plans are shown for reference and no payment details are collected.
        </p>
      </div>

      <Section title="Current plan">
        <div className="rounded-lg border bg-card p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{workspace.plan.name}</h2>
            <Pill tone="brand">Current</Pill>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {limits.map(([key, limit]) => {
              const usageKey = USAGE_KEYS[key];
              const used = usageKey !== undefined ? workspace.usage[usageKey] : undefined;
              return (
                <div key={key} className="space-y-1.5">
                  <div className="flex justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">{limitLabel(key)}</span>
                    <span className="tabular-nums">
                      {used !== undefined ? `${used} / ` : ""}
                      {formatLimit(limit)}
                    </span>
                  </div>
                  {used !== undefined && typeof limit === "number" && limit > 0 && (
                    <Progress value={Math.min(100, (used / limit) * 100)} aria-label={`${limitLabel(key)} used`} />
                  )}
                </div>
              );
            })}
          </div>
          {workspace.features.length > 0 && (
            <ul className="mt-5 flex flex-wrap gap-1.5 border-t pt-4">
              {workspace.features.map((feature) => (
                <Pill key={feature} tone="success" icon={Check}>
                  {featureLabel(feature)}
                </Pill>
              ))}
            </ul>
          )}
        </div>
      </Section>

      <Section title="Available plans">
        {plans.isPending ? (
          <CardGridSkeleton count={4} />
        ) : plans.isError ? (
          <ErrorState error={plans.error} onRetry={() => plans.refetch()} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {plans.data
              .filter((plan) => plan.is_public || plan.key === workspace.plan.key)
              .sort((a, b) => a.sort_order - b.sort_order)
              .map((plan) => {
                const current = plan.key === workspace.plan.key;
                return (
                  <div key={plan.key} className={cn("flex flex-col rounded-lg border bg-card p-4", current && "border-primary/50 ring-1 ring-primary/30")}>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-medium">{plan.name}</h3>
                      {current && <Pill tone="brand">Current</Pill>}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{plan.description}</p>
                    <p className="mt-3 text-2xl font-semibold tabular-nums">
                      {formatPrice(plan.price_monthly_cents, plan.currency)}
                      <span className="text-sm font-normal text-muted-foreground"> / month</span>
                    </p>
                    <ul className="mt-3 space-y-1 text-xs">
                      {orderedLimits(plan.limits).map(([key, value]) => (
                        <li key={key} className="flex justify-between gap-2">
                          <span className="text-muted-foreground">{limitLabel(key)}</span>
                          <span className="tabular-nums">{formatLimit(value)}</span>
                        </li>
                      ))}
                    </ul>
                    <Button className="mt-4" variant="outline" disabled title="Plan changes open in Phase 7">
                      {current ? "Current plan" : "Available in Phase 7"}
                    </Button>
                  </div>
                );
              })}
          </div>
        )}
      </Section>
    </div>
  );
}
