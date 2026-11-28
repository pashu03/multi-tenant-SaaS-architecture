import { cn } from "@/lib/utils";

/** OmniDesk mark: a ring (the workspace) with three connected nodes (apps/tools). */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-6", className)} fill="none">
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <circle cx="16" cy="16" r="7" stroke="white" strokeWidth="2.25" opacity="0.95" />
      <circle cx="16" cy="9" r="2.25" fill="white" />
      <circle cx="22.06" cy="19.5" r="2.25" fill="white" />
      <circle cx="9.94" cy="19.5" r="2.25" fill="white" />
    </svg>
  );
}

export function Logo({ className, showText = true }: { className?: string; showText?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <LogoMark />
      {showText && (
        <span className="text-[15px]">
          OmniDesk <span className="text-muted-foreground font-medium">AI</span>
        </span>
      )}
    </span>
  );
}
