"use client";

import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/common/page-header";
import { EXECUTION_STATUS_OPTIONS } from "@/components/common/status";
import type { ExecutionStatus } from "@/lib/api/types";
import { ExecutionsTable } from "./executions-table";

export function ExecutionsPage() {
  const params = useSearchParams();
  const requested = params.get("status");
  const initialStatus = EXECUTION_STATUS_OPTIONS.some((o) => o.value === requested) ? (requested as ExecutionStatus) : "";
  return (
    <div className="space-y-6">
      <PageHeader
        title="Execution History"
        description="Every MCP tool call in this workspace — manual tests today; assistant, agent and workflow runs as those modules ship."
      />
      <ExecutionsTable key={initialStatus} initialStatus={initialStatus} />
    </div>
  );
}
