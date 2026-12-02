"use client";

import { toast } from "sonner";
import { ErrorState, TableSkeleton } from "@/components/common/states";
import { SettingsCard } from "@/components/settings/settings-card";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/lib/api/errors";
import type { NotificationKind } from "@/lib/api/types";
import { useNotificationPreferences, useUpdateNotificationPreferences } from "@/lib/productivity-queries";
import { NOTIFICATION_KINDS } from "./notification-shared";

/** Per-kind in-app / email switches for the signed-in person in this workspace. */
export function NotificationPreferencesSettings() {
  const { workspace, workspaceId } = useWorkspaceContext();
  const prefs = useNotificationPreferences(workspaceId);
  const update = useUpdateNotificationPreferences(workspaceId);

  const toggle = (kind: NotificationKind, channel: "in_app" | "email", value: boolean) => {
    const current = prefs.data?.[kind] ?? { in_app: true, email: false };
    update.mutate(
      { [kind]: { ...current, [channel]: value } },
      {
        onSuccess: () => toast.success("Notification preferences saved"),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };

  return (
    <SettingsCard
      title="Notifications"
      description={
        <>
          Choose how OmniDesk tells you about things that need you in <strong>{workspace.name}</strong>. Emails go to
          your account address.
        </>
      }
    >
      {prefs.isPending ? (
        <TableSkeleton rows={4} columns={3} />
      ) : prefs.isError ? (
        <ErrorState compact error={prefs.error} onRetry={() => prefs.refetch()} />
      ) : (
        <div className="overflow-hidden rounded-md border">
          <table className="w-full text-sm">
            <caption className="sr-only">Notification channels per event</caption>
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Event
                </th>
                <th scope="col" className="w-16 px-2 py-2 text-center font-medium sm:w-20">
                  In-app
                </th>
                <th scope="col" className="w-16 px-2 py-2 text-center font-medium sm:w-20">
                  Email
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {NOTIFICATION_KINDS.map(({ kind, label, description, icon: Icon, tone }) => {
                const value = prefs.data[kind] ?? { in_app: true, email: false };
                return (
                  <tr key={kind}>
                    <th scope="row" className="px-3 py-2.5 text-left font-normal">
                      <span className="flex items-start gap-2">
                        <Icon className={`mt-0.5 size-4 shrink-0 ${tone}`} aria-hidden />
                        <span className="min-w-0">
                          <span className="block font-medium">{label}</span>
                          <span className="block text-xs text-muted-foreground">{description}</span>
                        </span>
                      </span>
                    </th>
                    <td className="px-2 py-2.5 text-center">
                      <Switch
                        checked={value.in_app}
                        disabled={update.isPending}
                        aria-label={`${label}: in-app`}
                        onCheckedChange={(v) => toggle(kind, "in_app", v)}
                      />
                    </td>
                    <td className="px-2 py-2.5 text-center">
                      <Switch
                        checked={value.email}
                        disabled={update.isPending}
                        aria-label={`${label}: email`}
                        onCheckedChange={(v) => toggle(kind, "email", v)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </SettingsCard>
  );
}
