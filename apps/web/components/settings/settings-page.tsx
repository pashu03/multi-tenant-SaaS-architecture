"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/common/page-header";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MemorySettings } from "@/components/memory/memory-settings";
import { NotificationPreferencesSettings } from "@/components/notifications/notification-preferences";
import { AppearanceSettings } from "./appearance-settings";
import { PrivacySettings } from "./privacy-settings";
import { ProfileSettings } from "./profile-settings";
import { SecuritySettings } from "./security-settings";
import { SsoSettings } from "./sso-settings";
import { SupportAccessSettings } from "./support-access-settings";
import { WorkspaceSettings } from "./workspace-settings";

const TABS = [
  { value: "profile", label: "Profile" },
  { value: "security", label: "Security" },
  { value: "workspace", label: "Workspace" },
  { value: "sso", label: "Single sign-on" },
  { value: "support", label: "Support access" },
  { value: "notifications", label: "Notifications" },
  { value: "memory", label: "AI memory" },
  { value: "appearance", label: "Appearance" },
  { value: "privacy", label: "Data & privacy" },
] as const;

type TabValue = (typeof TABS)[number]["value"];

/** Tabs only owners and admins can use. */
const ADMIN_TABS = new Set<TabValue>(["sso", "support"]);

export function SettingsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { can } = useWorkspaceContext();
  const tabs = TABS.filter((t) => !ADMIN_TABS.has(t.value) || can("workspace.update"));
  const requested = params.get("tab");
  const tab: TabValue = tabs.some((t) => t.value === requested) ? (requested as TabValue) : "profile";

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Manage your account, this workspace, sign-on, support access, notifications, AI memory and your data." />
      <Tabs value={tab} onValueChange={(value) => router.replace(`${pathname}?tab=${value}`, { scroll: false })}>
        <div className="overflow-x-auto">
          <TabsList variant="line">
            {tabs.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="max-w-2xl pt-4">
          <TabsContent value="profile">
            <ProfileSettings />
          </TabsContent>
          <TabsContent value="security">
            <SecuritySettings />
          </TabsContent>
          <TabsContent value="workspace">
            <WorkspaceSettings />
          </TabsContent>
          <TabsContent value="sso">
            <SsoSettings />
          </TabsContent>
          <TabsContent value="support">
            <SupportAccessSettings />
          </TabsContent>
          <TabsContent value="notifications">
            <NotificationPreferencesSettings />
          </TabsContent>
          <TabsContent value="memory">
            <MemorySettings />
          </TabsContent>
          <TabsContent value="appearance">
            <AppearanceSettings />
          </TabsContent>
          <TabsContent value="privacy">
            <PrivacySettings />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
