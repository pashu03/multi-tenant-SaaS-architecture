"use client";

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import type { Permission, WorkspaceDetail } from "@/lib/api/types";

interface WorkspaceContextValue {
  workspaceId: string;
  workspace: WorkspaceDetail;
  can: (permission: Permission) => boolean;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ workspace, children }: { workspace: WorkspaceDetail; children: ReactNode }) {
  const permissions = workspace.permissions;
  const can = useCallback((permission: Permission) => permissions.includes(permission), [permissions]);
  const value = useMemo(() => ({ workspaceId: workspace.id, workspace, can }), [workspace, can]);
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspaceContext(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspaceContext must be used inside a workspace route");
  return ctx;
}

/** Plain-language explanation shown when an action is disabled for lack of permission. */
export const PERMISSION_REASONS: Record<Permission, string> = {
  "workspace.read": "You need access to this workspace.",
  "workspace.update": "Only workspace owners and admins can change workspace settings.",
  "workspace.delete": "Only the workspace owner can delete the workspace.",
  "members.read": "You need access to this workspace.",
  "members.invite": "Only owners and admins can invite people.",
  "members.manage": "Only owners and admins can manage members.",
  "integrations.read": "You need access to this workspace.",
  "integrations.connect": "Viewers can't connect apps. Ask an admin for the member role.",
  "integrations.manage": "Only owners and admins can remove apps other people connected.",
  "agents.create": "Viewers can't create agents. Ask an admin for the member role.",
  "workflows.create": "Viewers can't create or run workflows. Ask an admin for the member role.",
  "knowledge.create": "Viewers can't add documents. Ask an admin for the member role.",
  "mcp.read": "You need access to this workspace.",
  "mcp.manage": "Only owners and admins can manage MCP servers and tools.",
  "mcp.execute": "Viewers can't run tools. Ask an admin for the member role.",
  "mcp.approve": "Only owners and admins can approve or reject executions.",
  "audit.read": "Only owners and admins can view the audit log.",
  "billing.read": "Only owners and admins can view billing.",
  "billing.manage": "Only the workspace owner can manage billing.",
};
