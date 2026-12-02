import type { Metadata } from "next";
import { Suspense } from "react";
import { AnalyticsPage } from "@/components/analytics/analytics-page";
import { CardGridSkeleton } from "@/components/common/states";

export const metadata: Metadata = { title: "Analytics" };

export default function AnalyticsRoute() {
  return (
    <Suspense fallback={<CardGridSkeleton count={4} />}>
      <AnalyticsPage />
    </Suspense>
  );
}
