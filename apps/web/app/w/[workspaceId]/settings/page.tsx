import type { Metadata } from "next";
import { Suspense } from "react";
import { SettingsPage } from "@/components/settings/settings-page";
import { TableSkeleton } from "@/components/common/states";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsRoute() {
  return (
    <Suspense fallback={<TableSkeleton rows={4} columns={2} />}>
      <SettingsPage />
    </Suspense>
  );
}
