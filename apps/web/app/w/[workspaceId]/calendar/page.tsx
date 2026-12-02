import type { Metadata } from "next";
import { Suspense } from "react";
import { CalendarPage } from "@/components/calendar/calendar-page";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Calendar" };

export default function CalendarRoute() {
  return (
    <Suspense fallback={<Skeleton className="h-[28rem] w-full rounded-lg" />}>
      <CalendarPage />
    </Suspense>
  );
}
