import type { Metadata } from "next";
import { Suspense } from "react";
import { ExecutionsPage } from "@/components/mcp/executions-page";
import { TableSkeleton } from "@/components/common/states";

export const metadata: Metadata = { title: "Execution History" };

export default function ExecutionsRoute() {
  return (
    <Suspense fallback={<TableSkeleton rows={6} columns={5} />}>
      <ExecutionsPage />
    </Suspense>
  );
}
