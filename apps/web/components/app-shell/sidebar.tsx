"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment } from "react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { User } from "@/lib/api/types";
import { GROUP_LABELS, modulePath, type ResolvedModule } from "@/lib/nav";
import { useUIStore } from "@/lib/stores/ui";
import { cn } from "@/lib/utils";
import { UserMenu } from "./user-menu";
import { WorkspaceSwitcher } from "./workspace-switcher";

export function isActivePath(pathname: string, href: string, isOverview: boolean) {
  if (isOverview) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavItem({
  module,
  href,
  active,
  collapsed,
  onNavigate,
}: {
  module: ResolvedModule;
  href: string;
  active: boolean;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const planned = module.status === "planned";
  const link = (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group flex h-8 items-center gap-2.5 rounded-md px-2 text-sm transition-colors",
        active
          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
          : "text-sidebar-foreground/75 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground",
        collapsed && "justify-center px-0",
      )}
    >
      <module.icon className={cn("size-4 shrink-0", active ? "text-primary" : "text-muted-foreground group-hover:text-foreground")} aria-hidden />
      {collapsed ? (
        <span className="sr-only">
          {module.label}
          {planned ? " (coming soon)" : ""}
        </span>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">{module.label}</span>
          {planned && (
            <span className="rounded border px-1 text-[10px] leading-4 font-medium text-muted-foreground">Soon</span>
          )}
        </>
      )}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">
        {module.label}
        {planned ? " · Soon" : ""}
      </TooltipContent>
    </Tooltip>
  );
}

export function SidebarContent({
  modules,
  workspaceId,
  user,
  collapsed = false,
  onNavigate,
}: {
  modules: ResolvedModule[];
  workspaceId: string;
  user: User;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const groups = Object.keys(GROUP_LABELS) as (keyof typeof GROUP_LABELS)[];

  return (
    <div className="flex h-full flex-col">
      <div className={cn("p-2", collapsed && "flex justify-center")}>
        <WorkspaceSwitcher collapsed={collapsed} />
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <nav aria-label="Workspace" className={cn("space-y-4 px-2 pt-1 pb-4", collapsed && "px-1.5")}>
          {groups.map((group) => {
            const items = modules.filter((m) => m.group === group);
            if (items.length === 0) return null;
            return (
              <Fragment key={group}>
                <div className="space-y-0.5">
                  {!collapsed && (
                    <p className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground/80 uppercase">
                      {GROUP_LABELS[group]}
                    </p>
                  )}
                  {items.map((module) => {
                    const href = modulePath(workspaceId, module);
                    return (
                      <NavItem
                        key={module.key}
                        module={module}
                        href={href}
                        active={isActivePath(pathname, href, module.key === "overview")}
                        collapsed={collapsed}
                        onNavigate={onNavigate}
                      />
                    );
                  })}
                </div>
              </Fragment>
            );
          })}
        </nav>
      </ScrollArea>
      <div className={cn("border-t p-2", collapsed && "flex justify-center")}>
        <UserMenu user={user} collapsed={collapsed} />
      </div>
    </div>
  );
}

export function DesktopSidebar(props: { modules: ResolvedModule[]; workspaceId: string; user: User }) {
  const collapsed = useUIStore((s) => s.sidebarCollapsed);
  const toggle = useUIStore((s) => s.toggleSidebar);
  return (
    <aside
      className={cn(
        "relative hidden shrink-0 border-r bg-sidebar transition-[width] duration-200 md:block",
        collapsed ? "w-14" : "w-60",
      )}
    >
      <div className="sticky top-0 h-dvh">
        <SidebarContent {...props} collapsed={collapsed} />
        <Button
          variant="outline"
          size="icon-xs"
          onClick={toggle}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          className="absolute top-14 -right-3 z-10 rounded-full bg-background shadow-xs"
        >
          {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </Button>
      </div>
    </aside>
  );
}
