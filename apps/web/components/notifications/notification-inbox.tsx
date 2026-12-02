"use client";

import { BellOff, CheckCheck } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ErrorState } from "@/components/common/states";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/lib/api/errors";
import { useMarkAllNotificationsRead, useNotificationCount, useNotifications } from "@/lib/productivity-queries";
import { cn } from "@/lib/utils";
import { NotificationItem } from "./notification-shared";

/** The notification list with "Unread only", "Mark all read" and cursor paging. */
export function NotificationInbox({
  onNavigate,
  className,
  listClassName,
}: {
  onNavigate?: () => void;
  className?: string;
  listClassName?: string;
}) {
  const { workspaceId } = useWorkspaceContext();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const switchId = useId();
  const list = useNotifications(workspaceId, unreadOnly);
  const count = useNotificationCount(workspaceId);
  const markAll = useMarkAllNotificationsRead(workspaceId);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = count.data?.unread ?? items.filter((n) => !n.read).length;

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex items-center gap-2">
          <Switch id={switchId} checked={unreadOnly} onCheckedChange={setUnreadOnly} size="sm" />
          <Label htmlFor={switchId} className="text-xs font-normal">
            Unread only
          </Label>
        </div>
        <Button
          variant="ghost"
          size="xs"
          disabled={unread === 0 || markAll.isPending}
          onClick={() =>
            markAll.mutate(undefined, {
              onSuccess: () => toast.success("All notifications marked as read"),
              onError: (error) => toast.error(errorMessage(error)),
            })
          }
        >
          {markAll.isPending ? <Spinner /> : <CheckCheck />} Mark all read
        </Button>
      </div>
      <div className={cn("min-h-0 flex-1 overflow-y-auto", listClassName)}>
        {list.isPending ? (
          <div className="space-y-3 p-3" aria-busy="true" aria-label="Loading notifications">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="flex gap-3">
                <Skeleton className="size-4 rounded-full" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : list.isError ? (
          <div className="p-3">
            <ErrorState compact error={list.error} onRetry={() => list.refetch()} />
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <BellOff className="size-6 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">{unreadOnly ? "No unread notifications" : "You're all caught up"}</p>
            <p className="text-xs text-muted-foreground">
              Approvals, task reminders, failed workflows and integration alerts appear here.
            </p>
          </div>
        ) : (
          <>
            <ul className="divide-y" aria-label="Notifications">
              {items.map((n) => (
                <NotificationItem key={n.id} notification={n} onNavigate={onNavigate} />
              ))}
            </ul>
            {list.hasNextPage && (
              <div className="border-t p-2 text-center">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={list.isFetchingNextPage}
                  onClick={() => list.fetchNextPage()}
                >
                  {list.isFetchingNextPage && <Spinner />} Load more
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
