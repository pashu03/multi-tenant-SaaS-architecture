import { Check, CloudOff } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatPrice } from "@/lib/format";
import { featureLabel, formatLimit, limitLabel, orderedLimits } from "@/lib/plans";
import { getPublicPlans } from "@/lib/server/plans";
import { cn } from "@/lib/utils";

export async function Pricing() {
  const plans = await getPublicPlans();

  if (!plans || plans.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-12 text-center">
        <CloudOff className="size-5 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">Pricing unavailable</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          We couldn&apos;t load current plans right now. Please check back shortly — you can still create a free account.
        </p>
        <Button asChild size="sm" className="mt-2">
          <Link href="/register">Create a free account</Link>
        </Button>
      </div>
    );
  }

  const highlighted = plans.length > 2 ? plans[1].key : null;

  return (
    <div className={cn("grid gap-3", plans.length >= 4 ? "md:grid-cols-2 xl:grid-cols-4" : "md:grid-cols-3")}>
      {plans.map((plan) => {
        const featured = plan.key === highlighted;
        return (
          <div
            key={plan.key}
            className={cn(
              "flex flex-col rounded-lg border bg-card p-5",
              featured && "border-primary/50 ring-1 ring-primary/30",
            )}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{plan.name}</h3>
              {featured && (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                  Recommended
                </span>
              )}
            </div>
            <p className="mt-1 min-h-10 text-sm text-muted-foreground">{plan.description}</p>
            <p className="mt-4">
              <span className="text-3xl font-semibold tracking-tight tabular-nums">
                {formatPrice(plan.price_monthly_cents, plan.currency)}
              </span>
              {plan.price_monthly_cents !== null && <span className="text-sm text-muted-foreground"> / month</span>}
            </p>
            <Button asChild className="mt-4" variant={featured ? "default" : "outline"}>
              <Link href="/register">{plan.price_monthly_cents === 0 ? "Start free" : `Choose ${plan.name}`}</Link>
            </Button>
            <ul className="mt-5 space-y-2 text-sm">
              {orderedLimits(plan.limits).map(([key, value]) => (
                <li key={key} className="flex justify-between gap-3">
                  <span className="text-muted-foreground">{limitLabel(key)}</span>
                  <span className="font-medium tabular-nums">{formatLimit(value)}</span>
                </li>
              ))}
            </ul>
            {plan.features.length > 0 && (
              <ul className="mt-4 space-y-1.5 border-t pt-4 text-sm">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                    <span>{featureLabel(feature)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function PricingSkeleton() {
  return (
    <div className="grid gap-3 md:grid-cols-3" aria-busy="true" aria-label="Loading pricing">
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="h-80 animate-pulse rounded-lg border bg-muted/40" />
      ))}
    </div>
  );
}
