import { CalendarDays, FolderGit2, HardDrive, Mail, Send, Sheet, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Recognizable tiles for the priority apps: each provider's brand color with a generic icon (lucide
 * ships no trademarked logos). Anything else falls back to a neutral monogram.
 */
const APPS: Record<string, { icon?: LucideIcon; text?: string; className: string }> = {
  github: { icon: FolderGit2, className: "bg-[#1f2328] text-white dark:bg-white dark:text-[#1f2328]" },
  gmail: { icon: Mail, className: "bg-[#ea4335] text-white" },
  linkedin: { text: "in", className: "bg-[#0a66c2] text-white font-bold" },
  google_calendar: { icon: CalendarDays, className: "bg-[#1a73e8] text-white" },
  google_drive: { icon: HardDrive, className: "bg-[#188038] text-white" },
  google_sheets: { icon: Sheet, className: "bg-[#0f9d58] text-white" },
  telegram: { icon: Send, className: "bg-[#229ed9] text-white" },
};

export function AppIcon({ appKey, name, size = "md" }: { appKey: string; name: string; size?: "sm" | "md" | "lg" }) {
  const app = APPS[appKey];
  const box = size === "lg" ? "size-11 rounded-xl" : size === "sm" ? "size-7 rounded-md" : "size-9 rounded-lg";
  const iconSize = size === "lg" ? "size-5" : size === "sm" ? "size-3.5" : "size-4.5";
  if (!app) {
    const letters = name
      .split(/[\s-]+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    return (
      <span
        aria-hidden
        className={cn(box, "flex shrink-0 items-center justify-center border bg-muted text-xs font-semibold text-muted-foreground")}
      >
        {letters}
      </span>
    );
  }
  const Icon = app.icon;
  return (
    <span aria-hidden className={cn(box, "flex shrink-0 items-center justify-center shadow-sm", app.className)}>
      {Icon ? <Icon className={iconSize} /> : <span className={size === "lg" ? "text-base" : "text-sm"}>{app.text}</span>}
    </span>
  );
}
