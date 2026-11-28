"use client";

import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PERMISSION_REASONS, useWorkspaceContext } from "@/components/app-shell/workspace-context";
import type { Permission } from "@/lib/api/types";

/**
 * Wraps a control that may be disabled; when `reason` is set, a tooltip explains why.
 * Disabled elements don't fire pointer events, so the tooltip anchors on a wrapper span.
 */
export function DisabledReason({ reason, children }: { reason?: string | null; children: ReactNode }) {
  if (!reason) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex cursor-not-allowed rounded-md" aria-label={reason}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  );
}

/** A Button that is disabled (with an explanatory tooltip) when the user lacks `permission`. */
export function PermissionButton({
  permission,
  disabledReason,
  disabled,
  ...props
}: ComponentProps<typeof Button> & { permission: Permission; disabledReason?: string | null }) {
  const { can } = useWorkspaceContext();
  const allowed = can(permission);
  const reason = !allowed ? PERMISSION_REASONS[permission] : (disabledReason ?? null);
  return (
    <DisabledReason reason={reason}>
      <Button {...props} disabled={disabled || !allowed || Boolean(disabledReason)} />
    </DisabledReason>
  );
}

export function usePermissionReason(permission: Permission): string | null {
  const { can } = useWorkspaceContext();
  return can(permission) ? null : PERMISSION_REASONS[permission];
}
