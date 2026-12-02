"use client";

import { AlertTriangle, Check, CreditCard, ExternalLink, Info, Lock, Receipt, RotateCcw } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PageHeader, Section } from "@/components/common/page-header";
import { CardGridSkeleton, EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import type { Billing, Plan, UsageLine } from "@/lib/api/types";
import {
  useBilling,
  useBillingPortal,
  useCancelSubscription,
  useCheckout,
  useInvoices,
} from "@/lib/commercial-queries";
import { formatDate, formatNumber, formatPrice, humanize } from "@/lib/format";
import { featureLabel, formatLimit, limitLabel, orderedLimits } from "@/lib/plans";
import { usePlans } from "@/lib/queries";
import { cn } from "@/lib/utils";

const PERIOD_SUFFIX: Record<UsageLine["period"], string> = { month: "this month", day: "today", total: "" };

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  active: "success",
  trialing: "success",
  past_due: "warning",
  incomplete: "warning",
  unpaid: "danger",
  canceled: "neutral",
};

/** Sends the browser to a Stripe-hosted page (Checkout or the Customer Portal). */
function goTo(url: string) {
  window.location.assign(url);
}

export function BillingPage() {
  const { workspaceId, can } = useWorkspaceContext();
  const allowed = can("billing.read");
  const billing = useBilling(workspaceId, allowed);
  useCheckoutReturnToast();

  if (!allowed) {
    return (
      <div className="space-y-6">
        <PageHeader title="Billing & Subscription" />
        <EmptyState icon={Lock} title="Owners and admins only" description="Ask a workspace owner about this workspace's plan." />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader title="Billing & Subscription" description="Your plan, what this workspace uses, and payments." />
      {billing.isPending ? (
        <CardGridSkeleton count={3} />
      ) : billing.isError ? (
        <ErrorState error={billing.error} onRetry={() => billing.refetch()} />
      ) : (
        <BillingContent billing={billing.data} />
      )}
    </div>
  );
}

/** Stripe sends the browser back with ?checkout=success|cancelled: say so once, then drop the query. */
function useCheckoutReturnToast() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const outcome = params.get("checkout");
  const shown = useRef(false);
  useEffect(() => {
    if (!outcome || shown.current) return;
    shown.current = true;
    if (outcome === "success") {
      toast.success("Payment received. Your new plan is applied as soon as Stripe confirms it — usually within seconds.");
    } else if (outcome === "cancelled") {
      toast.info("Checkout was cancelled. Nothing was charged.");
    }
    router.replace(pathname, { scroll: false });
  }, [outcome, pathname, router]);
}

function BillingContent({ billing }: { billing: Billing }) {
  const { workspaceId } = useWorkspaceContext();
  const { subscription, plan } = billing;
  const stripeManaged = subscription.managed_by === "stripe";
  const portal = useBillingPortal(workspaceId);
  const resume = useCancelSubscription(workspaceId, false);

  return (
    <>
      {!billing.stripe_enabled && (
        <Notice icon={Info} tone="info">
          Online payments aren&apos;t configured on this server, so plans can&apos;t be bought or changed here. Your current
          plan and usage are shown below.
        </Notice>
      )}
      {billing.stripe_enabled && !billing.can_manage && (
        <Notice icon={Lock} tone="info">
          Only the workspace owner can change the plan or payment details.
        </Notice>
      )}
      {subscription.status === "past_due" && (
        <Notice icon={AlertTriangle} tone="warning">
          Stripe couldn&apos;t charge the card on file. Your plan stays active while Stripe retries — update the payment
          method to keep it.
        </Notice>
      )}
      {stripeManaged && subscription.cancel_at_period_end && (
        <Notice
          icon={AlertTriangle}
          tone="warning"
          action={
            billing.can_manage && (
              <Button
                size="sm"
                variant="outline"
                disabled={resume.isPending}
                onClick={() =>
                  resume.mutate(undefined, {
                    onSuccess: () => toast.success("Your subscription will continue."),
                    onError: (error) => toast.error(errorMessage(error)),
                  })
                }
              >
                {resume.isPending ? <Spinner /> : <RotateCcw />} Resume subscription
              </Button>
            )
          }
        >
          Your {plan.name} plan cancels on{" "}
          <span className="font-medium">{formatDate(subscription.current_period_end)}</span>. The workspace then moves to
          the Free plan; nothing is deleted.
        </Notice>
      )}

      <Section title="Current plan">
        <div className="rounded-lg border bg-card p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{plan.name}</h2>
            <Pill tone={STATUS_TONE[subscription.status] ?? "neutral"}>{humanize(subscription.status)}</Pill>
            <Pill tone="neutral">{stripeManaged ? "Paid through Stripe" : "Managed by OmniDesk"}</Pill>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {formatPrice(plan.price_monthly_cents, plan.currency)}
            {plan.price_monthly_cents !== null && " / month"}
            {stripeManaged && subscription.current_period_end && !subscription.cancel_at_period_end && (
              <> · renews on {formatDate(subscription.current_period_end)}</>
            )}
          </p>
          {plan.features.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="Included features">
              {plan.features.map((feature) => (
                <li key={feature}>
                  <Pill tone="success" icon={Check}>
                    {featureLabel(feature)}
                  </Pill>
                </li>
              ))}
            </ul>
          )}
          {billing.stripe_enabled && billing.can_manage && subscription.has_billing_account && (
            <div className="mt-5 border-t pt-4">
              <Button
                variant="outline"
                disabled={portal.isPending}
                onClick={() =>
                  portal.mutate(undefined, {
                    onSuccess: ({ url }) => goTo(url),
                    onError: (error) => toast.error(errorMessage(error)),
                  })
                }
              >
                {portal.isPending ? <Spinner /> : <CreditCard />} Manage payment method & invoices
              </Button>
            </div>
          )}
        </div>
      </Section>

      <Section title="Usage" description="Downgrades never delete anything: over a limit, existing items keep working but new ones are blocked.">
        <ul className="grid gap-x-6 gap-y-4 rounded-lg border bg-card p-5 sm:grid-cols-2" aria-label="Usage">
          {billing.usage.map((line) => (
            <UsageMeter key={line.key} line={line} />
          ))}
        </ul>
      </Section>

      <PlansSection billing={billing} />

      {billing.stripe_enabled && subscription.has_billing_account && <InvoicesSection />}
    </>
  );
}

function Notice({
  icon: Icon,
  tone,
  children,
  action,
}: {
  icon: typeof Info;
  tone: "info" | "warning";
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div
      role={tone === "warning" ? "alert" : "status"}
      className={cn(
        "flex flex-col gap-3 rounded-lg border p-4 text-sm sm:flex-row sm:items-center",
        tone === "info" ? "border-info/30 bg-info/5" : "border-warning/40 bg-warning/5",
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon className={cn("mt-0.5 size-4 shrink-0", tone === "info" ? "text-info" : "text-warning")} aria-hidden />
        <p className="min-w-0">{children}</p>
      </div>
      {action}
    </div>
  );
}

export function UsageMeter({ line }: { line: UsageLine }) {
  const unlimited = line.limit === null;
  const ratio = !unlimited && line.limit ? line.used / line.limit : line.limit === 0 && line.used > 0 ? 1.01 : 0;
  const over = !unlimited && line.used > (line.limit ?? 0);
  const atLimit = !unlimited && !over && line.used >= (line.limit ?? 0) && (line.limit ?? 0) > 0;
  const warn = !unlimited && !over && ratio >= 0.8;
  const suffix = PERIOD_SUFFIX[line.period];
  return (
    <li className="space-y-1.5" data-state={over ? "over" : warn ? "warning" : "ok"}>
      <div className="flex justify-between gap-2 text-sm">
        <span className="min-w-0 text-muted-foreground">
          {line.label}
          {suffix && <span className="text-xs"> · {suffix}</span>}
        </span>
        <span className={cn("shrink-0 tabular-nums", over && "font-medium text-danger", warn && "text-warning")}>
          {formatNumber(line.used)} / {unlimited ? "Unlimited" : formatLimit(line.limit)}
        </span>
      </div>
      {!unlimited && (
        <Progress
          value={Math.min(100, ratio * 100)}
          aria-label={`${line.label} used`}
          className={cn(
            over && "[&>[data-slot=progress-indicator]]:bg-danger",
            warn && "[&>[data-slot=progress-indicator]]:bg-warning",
          )}
        />
      )}
      {over ? (
        <p className="text-xs text-danger">
          Over the limit: existing items keep working, but new ones are blocked until usage is under{" "}
          {formatNumber(line.limit)}.
        </p>
      ) : atLimit ? (
        <p className="text-xs text-warning">Limit reached — new ones are blocked until you upgrade.</p>
      ) : warn ? (
        <p className="text-xs text-warning">{Math.round(ratio * 100)}% used.</p>
      ) : null}
    </li>
  );
}

function PlansSection({ billing }: { billing: Billing }) {
  const { workspaceId } = useWorkspaceContext();
  const plans = usePlans();
  const checkout = useCheckout(workspaceId);
  const cancel = useCancelSubscription(workspaceId, true);
  const [pendingPlan, setPendingPlan] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const current = billing.plan;
  const { subscription } = billing;
  const stripeManaged = subscription.managed_by === "stripe";
  const canBuy = billing.stripe_enabled && billing.can_manage;

  const choose = (plan: Plan) => {
    setPendingPlan(plan.key);
    checkout.mutate(plan.key, {
      onSuccess: (result) => {
        if (result.status === "checkout" && result.url) {
          goTo(result.url);
          return;
        }
        setPendingPlan(null);
        toast.success(`Switched to the ${plan.name} plan. Stripe prorates the difference on your next invoice.`);
      },
      onError: (error) => {
        setPendingPlan(null);
        toast.error(errorMessage(error));
      },
    });
  };

  return (
    <Section title="Plans">
      {plans.isPending ? (
        <CardGridSkeleton count={4} />
      ) : plans.isError ? (
        <ErrorState error={plans.error} onRetry={() => plans.refetch()} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {plans.data
            .filter((plan) => plan.is_public || plan.key === current.key)
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((plan) => {
              const isCurrent = plan.key === current.key;
              const isEnterprise = plan.price_monthly_cents === null;
              const isFree = plan.price_monthly_cents === 0;
              let action: React.ReactNode;
              if (isCurrent) {
                action = (
                  <Button className="mt-4 w-full" variant="outline" disabled>
                    Current plan
                  </Button>
                );
              } else if (isEnterprise) {
                action = (
                  <p className="mt-4 rounded-md bg-muted/60 p-2.5 text-xs text-muted-foreground">
                    Arranged with the OmniDesk team — not bought online.
                  </p>
                );
              } else if (isFree) {
                action = stripeManaged ? (
                  subscription.cancel_at_period_end ? (
                    <Button className="mt-4 w-full" variant="outline" disabled>
                      Moves here on {formatDate(subscription.current_period_end)}
                    </Button>
                  ) : (
                    <Button
                      className="mt-4 w-full"
                      variant="outline"
                      disabled={!canBuy}
                      onClick={() => setConfirmCancel(true)}
                    >
                      Cancel subscription
                    </Button>
                  )
                ) : (
                  <Button className="mt-4 w-full" variant="outline" disabled title="Your plan is managed by the OmniDesk team">
                    Managed by OmniDesk
                  </Button>
                );
              } else {
                const upgrade = plan.sort_order > current.sort_order;
                const busy = checkout.isPending && pendingPlan === plan.key;
                action = (
                  <Button
                    className="mt-4 w-full"
                    variant={upgrade ? "default" : "outline"}
                    disabled={!canBuy || checkout.isPending}
                    title={!billing.stripe_enabled ? "Online payments aren't configured on this server" : undefined}
                    onClick={() => choose(plan)}
                  >
                    {busy && <Spinner />}
                    {upgrade ? `Upgrade to ${plan.name}` : `Switch to ${plan.name}`}
                  </Button>
                );
              }
              return (
                <div
                  key={plan.key}
                  aria-label={`${plan.name} plan`}
                  role="group"
                  className={cn(
                    "flex flex-col rounded-lg border bg-card p-4",
                    isCurrent && "border-primary/50 ring-1 ring-primary/30",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-medium">{plan.name}</h3>
                    {isCurrent && <Pill tone="brand">Current</Pill>}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{plan.description}</p>
                  <p className="mt-3 text-2xl font-semibold tabular-nums">
                    {formatPrice(plan.price_monthly_cents, plan.currency)}
                    {!isEnterprise && <span className="text-sm font-normal text-muted-foreground"> / month</span>}
                  </p>
                  <ul className="mt-3 flex-1 space-y-1 text-xs">
                    {orderedLimits(plan.limits).map(([key, value]) => (
                      <li key={key} className="flex justify-between gap-2">
                        <span className="text-muted-foreground">{limitLabel(key)}</span>
                        <span className="tabular-nums">{formatLimit(value)}</span>
                      </li>
                    ))}
                  </ul>
                  {action}
                </div>
              );
            })}
        </div>
      )}
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel subscription?"
        description={
          <>
            <p>
              Your {current.name} plan stays active until{" "}
              <span className="font-medium">{subscription.current_period_end ? formatDate(subscription.current_period_end) : "the end of the billing period"}</span>,
              then the workspace moves to the Free plan.
            </p>
            <p>Nothing is deleted. Over Free limits, existing items keep working but new ones are blocked.</p>
          </>
        }
        confirmLabel="Cancel subscription"
        destructive
        pending={cancel.isPending}
        error={cancel.isError ? errorMessage(cancel.error) : undefined}
        onConfirm={() =>
          cancel.mutate(undefined, {
            onSuccess: () => {
              setConfirmCancel(false);
              toast.success("Your subscription will end at the close of the billing period.");
            },
          })
        }
      />
    </Section>
  );
}

function InvoicesSection() {
  const { workspaceId } = useWorkspaceContext();
  const invoices = useInvoices(workspaceId, true);
  return (
    <Section title="Invoices">
      {invoices.isPending ? (
        <TableSkeleton rows={3} columns={4} />
      ) : invoices.isError ? (
        <ErrorState compact error={invoices.error} onRetry={() => invoices.refetch()} />
      ) : invoices.data.length === 0 ? (
        <EmptyState icon={Receipt} title="No invoices yet" description="Invoices appear here after the first payment." />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Invoice</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.data.map((invoice) => (
                <TableRow key={invoice.id}>
                  <TableCell className="font-medium">{invoice.number ?? invoice.id}</TableCell>
                  <TableCell>{formatDate(invoice.created)}</TableCell>
                  <TableCell>
                    <Pill tone={invoice.status === "paid" ? "success" : invoice.status === "open" ? "warning" : "neutral"}>
                      {humanize(invoice.status ?? "unknown")}
                    </Pill>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatPrice(invoice.status === "paid" ? invoice.amount_paid : invoice.amount_due, invoice.currency)}
                  </TableCell>
                  <TableCell>
                    {invoice.hosted_invoice_url && (
                      <Button asChild variant="ghost" size="icon-xs">
                        <a
                          href={invoice.hosted_invoice_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open invoice ${invoice.number ?? invoice.id}`}
                        >
                          <ExternalLink />
                        </a>
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}
