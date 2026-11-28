import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell, ShellSkeleton } from "@/components/app-shell/app-shell";

export const metadata: Metadata = {
  title: { default: "Workspace", template: "%s · OmniDesk AI" },
  robots: { index: false, follow: false },
};

export default function WorkspaceLayout({ children }: LayoutProps<"/w/[workspaceId]">) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
