import {
  CheckCircle2,
  CircleDashed,
  CircleSlash,
  Clock,
  Eye,
  Globe,
  Loader2,
  type LucideIcon,
  PencilLine,
  Repeat,
  ShieldAlert,
  Sparkle,
  XCircle,
} from "lucide-react";
import type {
  ExecutionStatus,
  IntegrationStatus,
  McpServerStatus,
  ReviewState,
  Role,
  ToolAnnotations,
  ToolPolicy,
} from "@/lib/api/types";
import { cn } from "@/lib/utils";

type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "brand";

const TONE_CLASSES: Record<Tone, string> = {
  neutral: "border-border bg-muted/60 text-muted-foreground",
  success: "border-success/25 bg-success/10 text-success",
  warning: "border-warning/30 bg-warning/10 text-warning",
  danger: "border-danger/25 bg-danger/10 text-danger",
  info: "border-info/25 bg-info/10 text-info",
  brand: "border-brand/25 bg-brand/10 text-brand",
};

export function Pill({
  tone = "neutral",
  icon: Icon,
  children,
  className,
  title,
  spin = false,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  children: React.ReactNode;
  className?: string;
  title?: string;
  spin?: boolean;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium whitespace-nowrap",
        TONE_CLASSES[tone],
        className,
      )}
    >
      {Icon && <Icon className={cn("size-3", spin && "animate-spin")} aria-hidden />}
      {children}
    </span>
  );
}

export function StatusDot({ tone, className }: { tone: Tone; className?: string }) {
  const color: Record<Tone, string> = {
    neutral: "bg-muted-foreground/50",
    success: "bg-success",
    warning: "bg-warning",
    danger: "bg-danger",
    info: "bg-info",
    brand: "bg-brand",
  };
  return <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full", color[tone], className)} />;
}

export const SERVER_STATUS: Record<McpServerStatus, { label: string; tone: Tone }> = {
  unknown: { label: "Not tested", tone: "neutral" },
  healthy: { label: "Healthy", tone: "success" },
  degraded: { label: "Degraded", tone: "warning" },
  unhealthy: { label: "Unhealthy", tone: "danger" },
  disconnected: { label: "Disconnected", tone: "neutral" },
};

export function ServerStatusPill({ status }: { status: McpServerStatus }) {
  const info = SERVER_STATUS[status] ?? SERVER_STATUS.unknown;
  return (
    <Pill tone={info.tone}>
      <StatusDot tone={info.tone} className="size-1.5" />
      {info.label}
    </Pill>
  );
}

const EXECUTION_STATUS: Record<ExecutionStatus, { label: string; tone: Tone; icon: LucideIcon; spin?: boolean }> = {
  pending_approval: { label: "Awaiting approval", tone: "warning", icon: Clock },
  running: { label: "Running", tone: "info", icon: Loader2, spin: true },
  succeeded: { label: "Succeeded", tone: "success", icon: CheckCircle2 },
  failed: { label: "Failed", tone: "danger", icon: XCircle },
  rejected: { label: "Rejected", tone: "neutral", icon: CircleSlash },
};

export function ExecutionStatusBadge({ status }: { status: ExecutionStatus }) {
  const info = EXECUTION_STATUS[status] ?? { label: status, tone: "neutral" as Tone, icon: CircleDashed };
  return (
    <Pill tone={info.tone} icon={info.icon} spin={info.spin}>
      {info.label}
    </Pill>
  );
}

export const EXECUTION_STATUS_OPTIONS: { value: ExecutionStatus; label: string }[] = (
  Object.keys(EXECUTION_STATUS) as ExecutionStatus[]
).map((value) => ({ value, label: EXECUTION_STATUS[value].label }));

const INTEGRATION_STATUS: Record<IntegrationStatus, { label: string; tone: Tone }> = {
  available: { label: "Available", tone: "success" },
  requires_approval: { label: "Requires approval", tone: "warning" },
  in_development: { label: "In development", tone: "info" },
  unsupported: { label: "Unsupported", tone: "neutral" },
};

export function IntegrationStatusBadge({ status }: { status: IntegrationStatus }) {
  const info = INTEGRATION_STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return <Pill tone={info.tone}>{info.label}</Pill>;
}

export const INTEGRATION_STATUS_LABELS = INTEGRATION_STATUS;

export function RoleBadge({ role }: { role: Role }) {
  const tone: Record<Role, Tone> = { owner: "brand", admin: "info", member: "neutral", viewer: "neutral" };
  return <Pill tone={tone[role]}>{role.charAt(0).toUpperCase() + role.slice(1)}</Pill>;
}

export function ReviewStateBadge({ state }: { state: ReviewState }) {
  if (state === "changed")
    return (
      <Pill tone="danger" icon={ShieldAlert} title="The server changed this tool's definition. Review it before re-enabling.">
        Changed
      </Pill>
    );
  if (state === "new")
    return (
      <Pill tone="info" icon={Sparkle} title="Newly discovered — not reviewed yet">
        New
      </Pill>
    );
  return (
    <Pill tone="success" icon={CheckCircle2}>
      Reviewed
    </Pill>
  );
}

export const POLICY_LABELS: Record<ToolPolicy, string> = {
  allow: "Allow",
  require_approval: "Require approval",
  deny: "Deny",
};

export function AnnotationBadges({ annotations }: { annotations: ToolAnnotations | null | undefined }) {
  if (!annotations) return <span className="text-xs text-muted-foreground">No hints</span>;
  const items: { key: string; label: string; tone: Tone; icon: LucideIcon; title: string }[] = [];
  if (annotations.read_only_hint)
    items.push({ key: "ro", label: "Read-only", tone: "success", icon: Eye, title: "Server hints the tool doesn't modify anything" });
  if (annotations.destructive_hint)
    items.push({ key: "de", label: "Destructive", tone: "danger", icon: ShieldAlert, title: "Server hints the tool may delete or overwrite data" });
  if (annotations.read_only_hint === false && !annotations.destructive_hint)
    items.push({ key: "wr", label: "Writes", tone: "warning", icon: PencilLine, title: "Server hints the tool modifies data" });
  if (annotations.idempotent_hint)
    items.push({ key: "id", label: "Idempotent", tone: "neutral", icon: Repeat, title: "Repeated calls have no additional effect" });
  if (annotations.open_world_hint)
    items.push({ key: "ow", label: "Open world", tone: "neutral", icon: Globe, title: "Interacts with external systems" });
  if (items.length === 0) return <span className="text-xs text-muted-foreground">No hints</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {items.map((item) => (
        <Pill key={item.key} tone={item.tone} icon={item.icon} title={item.title}>
          {item.label}
        </Pill>
      ))}
    </div>
  );
}
