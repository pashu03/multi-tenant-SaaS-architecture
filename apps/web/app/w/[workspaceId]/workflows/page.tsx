import type { Metadata } from "next";
import { WorkflowsPage } from "@/components/workflows/workflows-page";

export const metadata: Metadata = { title: "Workflow Automation" };

export default function WorkflowsRoute() {
  return <WorkflowsPage />;
}
