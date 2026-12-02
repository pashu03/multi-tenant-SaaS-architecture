"use client";

import { Bell, Settings2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { productivityKeys, useNotificationCount } from "@/lib/productivity-queries";
import { useUIEvents } from "@/lib/stores/ui";
import { NotificationInbox } from "./notification-inbox";

/** Top-bar bell: unread badge (polled every 30 s and on focus) and a popover inbox. */
export function NotificationBell() {
  const { workspaceId } = useWorkspaceContext();
  const qc = useQueryClient();
  const open = useUIEvents((s) => s.notificationsOpen);
  const setOpen = useUIEvents((s) => s.setNotificationsOpen);
  const count = useNotificationCount(workspaceId);
  const unread = count.data?.unread ?? 0;
  const previous = useRef(unread);

  // New notifications arrived while the inbox is open/cached: refresh the list too.
  useEffect(() => {
    if (unread !== previous.current) {
      previous.current = unread;
      void qc.invalidateQueries({ queryKey: [...productivityKeys.notificationsAll(workspaceId), "list"] });
    }
  }, [unread, qc, workspaceId]);

  const label = unread > 0 ? `Notifications, ${unread} unread` : "Notifications";

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void count.refetch();
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} className="relative">
          <Bell />
          {unread > 0 && (
            <span
              data-testid="notification-badge"
              aria-hidden
              className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] leading-none font-semibold text-white tabular-nums"
            >
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(24rem,calc(100vw-1.5rem))] gap-0 overflow-hidden p-0"
        aria-label="Notifications"
      >
        <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
          <h2 className="text-sm font-semibold">Notifications</h2>
          <Button variant="ghost" size="icon-xs" asChild>
            <Link
              href={`/w/${workspaceId}/settings?tab=notifications`}
              aria-label="Notification preferences"
              onClick={() => setOpen(false)}
            >
              <Settings2 />
            </Link>
          </Button>
        </div>
        {open && (
          <NotificationInbox onNavigate={() => setOpen(false)} className="max-h-[min(28rem,70dvh)]" />
        )}
        <div className="border-t px-3 py-2 text-center">
          <Link
            href={`/w/${workspaceId}/activity?view=inbox`}
            className="text-xs text-muted-foreground hover:text-foreground hover:underline"
            onClick={() => setOpen(false)}
          >
            Open the full inbox
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
