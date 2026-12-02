"use client";

import {
  AlertOctagon,
  ArrowDown,
  ArrowUp,
  Bot,
  ChevronsUp,
  GitBranch,
  type LucideIcon,
  Mail,
  Minus,
  PencilLine,
  Workflow,
} from "lucide-react";
import { Pill } from "@/components/common/status";
import type { Task, TaskPriority, TaskSourceType, TaskStatus } from "@/lib/api/types";
import { civilOf, formatInZone, todayCivil } from "@/lib/tz";

export const TASK_STATUSES: { value: TaskStatus; label: string; dot: string }[] = [
  { value: "todo", label: "To do", dot: "bg-muted-foreground/60" },
  { value: "in_progress", label: "In progress", dot: "bg-info" },
  { value: "blocked", label: "Blocked", dot: "bg-danger" },
  { value: "done", label: "Done", dot: "bg-success" },
];

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
};

export const TASK_PRIORITIES: { value: TaskPriority; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
];

const PRIORITY: Record<TaskPriority, { label: string; tone: "neutral" | "info" | "warning" | "danger"; icon: LucideIcon }> = {
  low: { label: "Low", tone: "neutral", icon: ArrowDown },
  medium: { label: "Medium", tone: "info", icon: Minus },
  high: { label: "High", tone: "warning", icon: ArrowUp },
  urgent: { label: "Urgent", tone: "danger", icon: ChevronsUp },
};

export function PriorityPill({ priority }: { priority: TaskPriority }) {
  const info = PRIORITY[priority] ?? PRIORITY.medium;
  return (
    <Pill tone={info.tone} icon={info.icon} title={`${info.label} priority`}>
      {info.label}
    </Pill>
  );
}

export function StatusPill({ status }: { status: TaskStatus }) {
  const info = TASK_STATUSES.find((s) => s.value === status) ?? TASK_STATUSES[0];
  return (
    <Pill>
      <span aria-hidden className={`size-1.5 rounded-full ${info.dot}`} />
      {info.label}
    </Pill>
  );
}

export const SOURCE_INFO: Record<TaskSourceType, { label: string; icon: LucideIcon }> = {
  manual: { label: "Manual", icon: PencilLine },
  ai: { label: "AI suggestion", icon: Bot },
  email: { label: "Email", icon: Mail },
  github: { label: "GitHub", icon: GitBranch },
  workflow: { label: "Workflow", icon: Workflow },
};

/** Only http(s) links are rendered as links. */
export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function SourceLink({ task, className }: { task: Task; className?: string }) {
  if (task.source.type === "manual") return null;
  const info = SOURCE_INFO[task.source.type] ?? SOURCE_INFO.manual;
  const Icon = info.icon;
  const label = task.source.label || info.label;
  const href = safeExternalUrl(task.source.url);
  const content = (
    <>
      <Icon className="size-3" aria-hidden />
      <span className="truncate">{label}</span>
    </>
  );
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex max-w-48 items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline ${className ?? ""}`}
      onClick={(e) => e.stopPropagation()}
      title={`Open source: ${label}`}
    >
      {content}
    </a>
  ) : (
    <span className={`inline-flex max-w-48 items-center gap-1 text-xs text-muted-foreground ${className ?? ""}`}>{content}</span>
  );
}

/** "Today 17:00", "Tomorrow", "12 Dec" — in the person's time zone. */
export function formatDue(iso: string, timeZone: string): string {
  const day = civilOf(iso, timeZone);
  const today = todayCivil(timeZone);
  const time = formatInZone(iso, timeZone, { hour: "numeric", minute: "2-digit" });
  if (day === today) return `Today ${time}`;
  const year = day.slice(0, 4) === today.slice(0, 4);
  return formatInZone(iso, timeZone, {
    month: "short",
    day: "numeric",
    ...(year ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

export function DueLabel({ task, timeZone }: { task: Task; timeZone: string }) {
  if (!task.due_at) return null;
  const overdue = task.overdue && task.status !== "done";
  return (
    <span
      className={overdue ? "inline-flex items-center gap-1 text-xs font-medium text-danger" : "text-xs text-muted-foreground"}
      title={formatInZone(task.due_at, timeZone, { dateStyle: "full", timeStyle: "short" })}
    >
      {overdue && <AlertOctagon className="size-3" aria-hidden />}
      {overdue ? "Overdue · " : "Due "}
      {formatDue(task.due_at, timeZone)}
    </span>
  );
}
