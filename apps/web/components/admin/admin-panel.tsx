"use client";

import { ArrowLeft, ShieldAlert, Store } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { Logo } from "@/components/brand/logo";
import { EmptyState, ErrorState } from "@/components/common/states";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isApiError } from "@/lib/api/client";
import { useMe, useWorkspaces } from "@/lib/queries";
import { useUIStore } from "@/lib/stores/ui";
import { AdminAudit, AdminSupportGrants } from "./admin-audit";
import { AdminOverviewTab } from "./admin-overview";
import { AdminUsers } from "./admin-users";
import { AdminWorkspaces } from "./admin-workspaces";

const TABS = [
  { value: "overview", label: "Overview" },
  { value: "workspaces", label: "Workspaces" },
  { value: "users", label: "Users" },
  { value: "support", label: "Support access" },
  { value: "audit", label: "Audit log" },
] as const;
type TabValue = (typeof TABS)[number]["value"];

/** /admin — platform administration: aggregate metrics and metadata only. */
export function AdminPanel() {
  const me = useMe();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requested = params.get("tab");
  const tab: TabValue = TABS.some((t) => t.value === requested) ? (requested as TabValue) : "overview";
  const signedOut = me.isError && isApiError(me.error) && me.error.status === 401;
  useEffect(() => {
    if (signedOut) router.replace(`/login?next=${encodeURIComponent("/admin")}`);
  }, [signedOut, router]);

  let body: React.ReactNode;
  if (me.isPending) {
    body = (
      <div className="flex justify-center py-20">
        <Spinner />
      </div>
    );
  } else if (me.isError) {
    body = <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  } else if (!me.data.is_platform_admin) {
    body = (
      <EmptyState
        icon={ShieldAlert}
        title="Platform administrators only"
        description="This area is for OmniDesk platform administrators. If you need help with your workspace, use Help & documentation."
        action={
          <Button asChild variant="outline">
            <Link href="/app">Back to your workspace</Link>
          </Button>
        }
      />
    );
  } else {
    body = (
      <Tabs value={tab} onValueChange={(value) => router.replace(`${pathname}?tab=${value}`, { scroll: false })}>
        <div className="overflow-x-auto">
          <TabsList variant="line">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="pt-5">
          <TabsContent value="overview">
            <AdminOverviewTab />
          </TabsContent>
          <TabsContent value="workspaces">
            <AdminWorkspaces selfId={me.data.id} />
          </TabsContent>
          <TabsContent value="users">
            <AdminUsers selfId={me.data.id} />
          </TabsContent>
          <TabsContent value="support">
            <AdminSupportGrants />
          </TabsContent>
          <TabsContent value="audit">
            <AdminAudit />
          </TabsContent>
        </div>
      </Tabs>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b bg-card/60">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6">
          <Link href="/app" aria-label="OmniDesk home" className="shrink-0">
            <Logo />
          </Link>
          <span className="hidden rounded-full border px-2 py-0.5 text-[11px] font-medium text-muted-foreground sm:inline">
            Admin panel
          </span>
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
            <Button asChild variant="ghost" size="sm">
              <Link href="/app">
                <ArrowLeft /> <span className="hidden sm:inline">Back to workspace</span>
                <span className="sm:hidden">Back</span>
              </Link>
            </Button>
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Admin panel</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Platform-wide figures and account metadata. Workspace content is never shown here; diagnostics need an
            owner-approved, time-limited support grant.
          </p>
        </div>
        {me.data?.is_platform_admin && <MarketplaceAdminLink />}
        </div>
        {body}
      </main>
    </div>
  );
}

/** Marketplace listings are managed inside a workspace's MCP Marketplace page (Manage listings tab). */
function MarketplaceAdminLink() {
  const workspaces = useWorkspaces();
  const lastWorkspaceId = useUIStore((s) => s.lastWorkspaceId);
  const target = workspaces.data?.find((w) => w.id === lastWorkspaceId) ?? workspaces.data?.[0];
  if (!target) return null;
  return (
    <Button asChild variant="outline" size="sm" className="self-start sm:self-auto">
      <Link href={`/w/${target.id}/mcp-marketplace?tab=manage`}>
        <Store /> Marketplace listings
      </Link>
    </Button>
  );
}
