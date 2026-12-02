"use client";

import {
  AlertTriangle,
  Bell,
  BookX,
  CalendarClock,
  CreditCard,
  Hourglass,
  LifeBuoy,
  type LucideIcon,
  PlugZap,
  ShieldQuestion,
  Trash2,
  UserPlus,
  XCircle,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RelativeTime } from "@/components/common/relative-time";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import type { AppNotification, NotificationKind } from "@/lib/api/types";
import { useDeleteNotification, useMarkNotificationRead } from "@/lib/productivity-queries";
import { cn } from "@/lib/utils";

export const NOTIFICATION_KINDS: {
  kind: NotificationKind;
  label: string;
  description: string;
  icon: LucideIcon;
  tone: string;
}[] = [
  {
    kind: "approval_requested",
    label: "Approval requests",
    description: "An action is waiting for your approval.",
    icon: ShieldQuestion,
    tone: "text-warning",
  },
  {
    kind: "workflow_waiting",
    label: "Workflow waiting",
    description: "A workflow paused until you approve a step.",
    icon: Hourglass,
    tone: "text-warning",
  },
  {
    kind: "workflow_failed",
    label: "Workflow failures",
    description: "A workflow run failed.",
    icon: XCircle,
    tone: "text-danger",
  },
  { kind: "task_due", label: "Task reminders", description: "A task reminder is due.", icon: CalendarClock, tone: "text-info" },
  {
    kind: "task_assigned",
    label: "Task assignments",
    description: "Someone assigned a task to you.",
    icon: UserPlus,
    tone: "text-brand",
  },
  {
    kind: "integration_alert",
    label: "Integration alerts",
    description: "An MCP server keeps failing (owners and admins).",
    icon: PlugZap,
    tone: "text-danger",
  },
  {
    kind: "knowledge_failed",
    label: "Knowledge Base failures",
    description: "A document couldn't be processed.",
    icon: BookX,
    tone: "text-danger",
  },
  {
    kind: "billing",
    label: "Billing",
    description: "Plan changes and failed payments (owners).",
    icon: CreditCard,
    tone: "text-brand",
  },
  {
    kind: "support_access",
    label: "Support access requests",
    description: "OmniDesk support asks to view this workspace's diagnostics (owners).",
    icon: LifeBuoy,
    tone: "text-warning",
  },
  { kind: "system", label: "System messages", description: "Important notices about OmniDesk.", icon: Bell, tone: "text-muted-foreground" },
];

const BY_KIND = new Map(NOTIFICATION_KINDS.map((k) => [k.kind, k]));

export function notificationKindInfo(kind: string) {
  return (
    BY_KIND.get(kind as NotificationKind) ?? {
      kind: kind as NotificationKind,
      label: kind,
      description: "",
      icon: AlertTriangle,
      tone: "text-muted-foreground",
    }
  );
}

/** Only in-app paths are followed; anything else is ignored. */
export function safeInternalLink(link: string | null | undefined): string | null {
  if (!link || !link.startsWith("/") || link.startsWith("//")) return null;
  return link;
}

/** One notification: clicking marks it read and opens its link. */
export function NotificationItem({
  notification,
  onNavigate,
  className,
}: {
  notification: AppNotification;
  onNavigate?: () => void;
  className?: string;
}) {
  const { workspaceId } = useWorkspaceContext();
  const router = useRouter();
  const markRead = useMarkNotificationRead(workspaceId);
  const remove = useDeleteNotification(workspaceId);
  const info = notificationKindInfo(notification.kind);
  const Icon = info.icon;
  const link = safeInternalLink(notification.link);

  const open = () => {
    if (!notification.read) markRead.mutate(notification.id);
    if (link) {
      onNavigate?.();
      router.push(link);
    }
  };

  return (
    <li
      className={cn("group relative flex items-start gap-3 px-3 py-2.5", !notification.read && "bg-brand/5", className)}
      data-unread={!notification.read || undefined}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", info.tone)} aria-hidden />
      <button
        type="button"
        onClick={open}
        className="min-w-0 flex-1 space-y-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded-sm"
        aria-label={`${notification.read ? "" : "Unread: "}${notification.title}`}
      >
        <span className="flex items-center gap-1.5">
          {!notification.read && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-brand" />}
          <span className={cn("line-clamp-2 text-sm break-words", !notification.read && "font-medium")}>
            {notification.title}
          </span>
        </span>
        {notification.body && (
          <span className="line-clamp-2 block text-xs break-words text-muted-foreground">{notification.body}</span>
        )}
        <span className="block text-[11px] text-muted-foreground">
          {info.label} · <RelativeTime value={notification.created_at} />
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon-xs"
        className="shrink-0 opacity-70 group-hover:opacity-100"
        aria-label={`Delete notification: ${notification.title}`}
        disabled={remove.isPending}
        onClick={() =>
          remove.mutate(notification.id, { onError: (error) => toast.error(errorMessage(error)) })
        }
      >
        <Trash2 />
      </Button>
    </li>
  );
}
