import type { Metadata } from "next";
import { Suspense } from "react";
import { BillingPage } from "@/components/billing/billing-page";
import { CardGridSkeleton } from "@/components/common/states";

export const metadata: Metadata = { title: "Billing & Subscription" };

export default function BillingRoute() {
  return (
    <Suspense fallback={<CardGridSkeleton count={3} />}>
      <BillingPage />
    </Suspense>
  );
}
