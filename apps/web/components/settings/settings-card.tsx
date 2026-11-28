import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function SettingsCard({
  title,
  description,
  children,
  footer,
  danger = false,
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  danger?: boolean;
}) {
  return (
    <section className={cn("rounded-lg border bg-card", danger && "border-danger/40")}>
      <div className="space-y-1 p-5">
        <h2 className={cn("font-medium", danger && "text-danger")}>{title}</h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
        {children && <div className="pt-3">{children}</div>}
      </div>
      {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t bg-muted/30 px-5 py-3">{footer}</div>}
    </section>
  );
}
