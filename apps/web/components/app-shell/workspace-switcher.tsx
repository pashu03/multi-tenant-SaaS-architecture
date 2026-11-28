"use client";

import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { initials } from "@/lib/format";
import { useWorkspaces } from "@/lib/queries";
import { useUIEvents, useUIStore } from "@/lib/stores/ui";
import { cn } from "@/lib/utils";
import { useWorkspaceContext } from "./workspace-context";

function WorkspaceAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-[10px] font-semibold text-primary",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

export function WorkspaceSwitcher({ collapsed = false }: { collapsed?: boolean }) {
  const router = useRouter();
  const { workspace } = useWorkspaceContext();
  const workspaces = useWorkspaces();
  const setLastWorkspaceId = useUIStore((s) => s.setLastWorkspaceId);
  const setCreateOpen = useUIEvents((s) => s.setCreateWorkspaceOpen);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className={cn("h-10 w-full justify-start gap-2 px-2", collapsed && "size-10 justify-center px-0")}
          aria-label={`Current workspace: ${workspace.name}. Switch workspace`}
        >
          <WorkspaceAvatar name={workspace.name} />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-medium">{workspace.name}</span>
                <span className="block truncate text-[11px] font-normal text-muted-foreground">
                  {workspace.type === "personal" ? "Personal" : "Team"} · {workspace.plan.name}
                </span>
              </span>
              <ChevronsUpDown className="text-muted-foreground" />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Workspaces</DropdownMenuLabel>
        <DropdownMenuGroup>
          {workspaces.isPending &&
            Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="px-2 py-1.5">
                <Skeleton className="h-5 w-full" />
              </div>
            ))}
          {workspaces.isError && (
            <div className="px-2 py-1.5 text-xs text-danger">Couldn&apos;t load workspaces.</div>
          )}
          {workspaces.data?.map((w) => (
            <DropdownMenuItem
              key={w.id}
              onSelect={() => {
                setLastWorkspaceId(w.id);
                router.push(`/w/${w.id}`);
              }}
            >
              <WorkspaceAvatar name={w.name} className="size-5" />
              <span className="min-w-0 flex-1 truncate">{w.name}</span>
              <span className="text-[11px] text-muted-foreground capitalize">{w.role}</span>
              {w.id === workspace.id && <Check className="size-3.5" aria-label="Current" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setCreateOpen(true)}>
          <Plus /> Create workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
