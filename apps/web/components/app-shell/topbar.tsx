"use client";

import { Menu, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShortcutKbd } from "@/components/common/shortcut";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { NotificationBell } from "@/components/notifications/notification-bell";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { MODULES } from "@/lib/nav";
import { useUIEvents } from "@/lib/stores/ui";
import { useWorkspaceContext } from "./workspace-context";

function useCurrentModuleLabel() {
  const pathname = usePathname();
  const { workspaceId } = useWorkspaceContext();
  const rest = pathname.replace(`/w/${workspaceId}`, "").split("/").filter(Boolean);
  const current = MODULES.find((m) => m.segment === (rest[0] ?? ""));
  return { current, hasChild: rest.length > 1 };
}

export function Topbar() {
  const { workspace, workspaceId } = useWorkspaceContext();
  const { current, hasChild } = useCurrentModuleLabel();
  const setCommandOpen = useUIEvents((s) => s.setCommandOpen);
  const setMobileNavOpen = useUIEvents((s) => s.setMobileNavOpen);

  return (
    <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur sm:px-4">
      <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}>
        <Menu />
      </Button>
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="flex-nowrap">
          <BreadcrumbItem className="hidden min-w-0 sm:inline-flex">
            <BreadcrumbLink asChild>
              <Link href={`/w/${workspaceId}`} className="truncate">
                {workspace.name}
              </Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          {current && current.key !== "overview" && (
            <>
              <BreadcrumbSeparator className="hidden sm:inline-flex" />
              <BreadcrumbItem className="min-w-0">
                {hasChild ? (
                  <BreadcrumbLink asChild>
                    <Link href={`/w/${workspaceId}/${current.segment}`} className="truncate">
                      {current.label}
                    </Link>
                  </BreadcrumbLink>
                ) : (
                  <BreadcrumbPage className="truncate">{current.label}</BreadcrumbPage>
                )}
              </BreadcrumbItem>
            </>
          )}
          {(!current || current.key === "overview") && (
            <BreadcrumbItem className="sm:hidden">
              <BreadcrumbPage>{workspace.name}</BreadcrumbPage>
            </BreadcrumbItem>
          )}
        </BreadcrumbList>
      </Breadcrumb>
      <Button
        variant="outline"
        size="sm"
        className="hidden w-56 justify-start gap-2 text-muted-foreground sm:inline-flex"
        onClick={() => setCommandOpen(true)}
      >
        <Search />
        <span className="flex-1 text-left">Search or jump to…</span>
        <ShortcutKbd />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="sm:hidden"
        aria-label="Open command palette"
        onClick={() => setCommandOpen(true)}
      >
        <Search />
      </Button>
      <NotificationBell />
      <ThemeToggle />
    </header>
  );
}
