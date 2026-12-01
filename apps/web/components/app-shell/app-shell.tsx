"use client";

import { MailWarning, SearchX } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, type ReactNode } from "react";
import { LogoMark } from "@/components/brand/logo";
import { ResendVerificationButtonInline } from "@/components/app-shell/resend-inline";
import { EmptyState, ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiError } from "@/lib/api/client";
import { resolveModules } from "@/lib/nav";
import { useMe, useMeta, useWorkspace } from "@/lib/queries";
import { useWorkflows } from "@/lib/workflow-queries";
import { useUIEvents, useUIStore } from "@/lib/stores/ui";
import { CommandPalette } from "./command-palette";
import { CreateWorkspaceDialog } from "./create-workspace-dialog";
import { DesktopSidebar, SidebarContent } from "./sidebar";
import { Topbar } from "./topbar";
import { WorkspaceProvider } from "./workspace-context";

export function AppShell({ children }: { children: ReactNode }) {
  const params = useParams<{ workspaceId: string }>();
  const workspaceId = params.workspaceId;
  const me = useMe();
  const meta = useMeta();
  const workspace = useWorkspace(workspaceId);
  const setLastWorkspaceId = useUIStore((s) => s.setLastWorkspaceId);
  const lastWorkspaceId = useUIStore((s) => s.lastWorkspaceId);

  useEffect(() => {
    if (workspace.data) setLastWorkspaceId(workspace.data.id);
  }, [workspace.data, setLastWorkspaceId]);

  // Show Workflow Automation as soon as its API answers, even if /meta still reports it as planned.
  const workflowsMeta = meta.data?.modules.find((m) => m.key === "workflows");
  const workflowsProbe = useWorkflows(workspaceId, {
    enabled: Boolean(workspace.data) && workflowsMeta?.status !== "available",
    retry: false,
  });
  const probed = workflowsProbe.isSuccess;
  const modules = useMemo(
    () => resolveModules(meta.data, workspace.data?.permissions, probed ? new Set(["workflows" as const]) : undefined),
    [meta.data, workspace.data?.permissions, probed],
  );

  if (workspace.isError || me.isError) {
    const error = workspace.error ?? me.error;
    const notFound = isApiError(error) && (error.status === 404 || error.status === 403);
    return (
      <main id="main" className="flex min-h-dvh items-center justify-center p-6">
        <div className="w-full max-w-md">
          {notFound ? (
            <EmptyState
              icon={SearchX}
              title="Workspace unavailable"
              description="This workspace doesn't exist or you're no longer a member."
              action={
                <Button
                  asChild
                  onClick={() => {
                    if (lastWorkspaceId === workspaceId) setLastWorkspaceId(null);
                  }}
                >
                  <Link href="/app">Go to my workspaces</Link>
                </Button>
              }
            />
          ) : (
            <ErrorState
              error={error}
              onRetry={() => {
                void workspace.refetch();
                void me.refetch();
              }}
            />
          )}
        </div>
      </main>
    );
  }

  if (!workspace.data || !me.data) return <ShellSkeleton />;

  const user = me.data;

  return (
    <WorkspaceProvider workspace={workspace.data}>
      <div className="flex min-h-dvh">
        <DesktopSidebar modules={modules} workspaceId={workspaceId} user={user} />
        <MobileNav modules={modules} workspaceId={workspaceId} user={user} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar />
          {!user.email_verified && (
            <div role="status" className="flex flex-wrap items-center gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-sm">
              <MailWarning className="size-4 text-warning" aria-hidden />
              <span className="flex-1">
                Verify <span className="font-medium">{user.email}</span> to secure your account.
              </span>
              <ResendVerificationButtonInline email={user.email} />
            </div>
          )}
          <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
            {children}
          </main>
        </div>
      </div>
      <CommandPalette modules={modules} />
      <CreateWorkspaceDialog />
    </WorkspaceProvider>
  );
}

function MobileNav(props: Parameters<typeof SidebarContent>[0]) {
  const open = useUIEvents((s) => s.mobileNavOpen);
  const setOpen = useUIEvents((s) => s.setMobileNavOpen);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="left" className="w-72 gap-0 bg-sidebar p-0" showCloseButton={false}>
        <SheetHeader className="sr-only">
          <SheetTitle>Navigation</SheetTitle>
          <SheetDescription>Workspace navigation</SheetDescription>
        </SheetHeader>
        <SidebarContent {...props} onNavigate={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}

export function ShellSkeleton() {
  return (
    <div className="flex min-h-dvh" aria-busy="true" aria-label="Loading workspace">
      <div className="hidden w-60 shrink-0 space-y-4 border-r bg-sidebar p-3 md:block">
        <div className="flex items-center gap-2">
          <LogoMark />
          <Skeleton className="h-4 w-28" />
        </div>
        <div className="space-y-2 pt-4">
          {Array.from({ length: 9 }).map((_, i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
      </div>
      <div className="flex-1">
        <div className="h-12 border-b" />
        <div className="mx-auto max-w-7xl space-y-4 px-6 py-6">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-80" />
          <div className="grid gap-3 pt-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
