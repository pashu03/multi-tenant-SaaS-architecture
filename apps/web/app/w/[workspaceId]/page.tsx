import type { Metadata } from "next";
import { OverviewPage } from "@/components/overview/overview";

export const metadata: Metadata = { title: "Overview" };

export default function WorkspaceOverviewPage() {
  return <OverviewPage />;
}
