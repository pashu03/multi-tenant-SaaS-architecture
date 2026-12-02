import type { Metadata } from "next";
import { Suspense } from "react";
import { ActivityPage } from "@/components/activity/activity-page";
import { TableSkeleton } from "@/components/common/states";

export const metadata: Metadata = { title: "Activity & Notifications" };

export default function ActivityRoute() {
  return (
    <Suspense fallback={<TableSkeleton rows={6} columns={3} />}>
      <ActivityPage />
    </Suspense>
  );
}
