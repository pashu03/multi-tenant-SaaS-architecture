import type { Metadata } from "next";
import { WorkflowEditor } from "@/components/workflows/workflow-editor";

export const metadata: Metadata = { title: "Workflow" };

export default function WorkflowRoute() {
  return <WorkflowEditor />;
}
