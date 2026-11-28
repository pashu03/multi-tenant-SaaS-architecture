"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LogoMark } from "@/components/brand/logo";
import { EmptyState, ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useWorkspaces } from "@/lib/queries";
import { useUIEvents, useUIHydrated, useUIStore } from "@/lib/stores/ui";
import { CreateWorkspaceDialog } from "./create-workspace-dialog";

/** /app — picks the last-used workspace (or the first one) and redirects into it. */
export function WorkspaceRedirect() {
  const router = useRouter();
  const workspaces = useWorkspaces();
  const lastWorkspaceId = useUIStore((s) => s.lastWorkspaceId);
  const hydrated = useUIHydrated();
  const setCreateOpen = useUIEvents((s) => s.setCreateWorkspaceOpen);

  const target =
    workspaces.data && workspaces.data.length > 0
      ? (workspaces.data.find((w) => w.id === lastWorkspaceId) ?? workspaces.data[0])
      : null;

  useEffect(() => {
    if (target && hydrated) router.replace(`/w/${target.id}`);
  }, [target, hydrated, router]);

  return (
    <main id="main" className="flex min-h-dvh items-center justify-center p-6">
      {workspaces.isError ? (
        <div className="w-full max-w-md">
          <ErrorState error={workspaces.error} onRetry={() => workspaces.refetch()} />
        </div>
      ) : workspaces.data && workspaces.data.length === 0 ? (
        <div className="w-full max-w-md">
          <EmptyState
            title="No workspaces yet"
            description="Create a workspace to start connecting your tools."
            action={
              <Button onClick={() => setCreateOpen(true)}>
                <Plus /> Create workspace
              </Button>
            }
          />
          <CreateWorkspaceDialog />
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 text-sm text-muted-foreground" role="status">
          <LogoMark className="size-8" />
          <span className="flex items-center gap-2">
            <Spinner /> Opening your workspace…
          </span>
        </div>
      )}
    </main>
  );
}
