import type { Metadata } from "next";
import { WorkflowRunPage } from "@/components/workflows/run-view";

export const metadata: Metadata = { title: "Workflow run" };

export default function WorkflowRunRoute() {
  return <WorkflowRunPage />;
}
