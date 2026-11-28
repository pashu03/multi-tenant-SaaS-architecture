import type { Metadata } from "next";
import { WorkspaceRedirect } from "@/components/app-shell/workspace-redirect";

export const metadata: Metadata = { title: "Opening workspace", robots: { index: false } };

export default function AppEntryPage() {
  return <WorkspaceRedirect />;
}
