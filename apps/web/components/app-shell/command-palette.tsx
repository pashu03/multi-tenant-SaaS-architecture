"use client";

import {
  Bell,
  BookOpen,
  CalendarDays,
  CalendarSearch,
  ListPlus,
  LogOut,
  Monitor,
  Moon,
  Plus,
  Search,
  Server,
  ShieldCheck,
  Store,
  Sun,
  Workflow,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { useKnowledgeQuickSearch } from "@/lib/knowledge-queries";
import { modulePath, type ResolvedModule } from "@/lib/nav";
import { useMe, useWorkspaces } from "@/lib/queries";
import { useUIEvents, useUIStore } from "@/lib/stores/ui";
import { useLogout } from "./use-logout";
import { useWorkspaceContext } from "./workspace-context";

export function CommandPalette({ modules }: { modules: ResolvedModule[] }) {
  const router = useRouter();
  const open = useUIEvents((s) => s.commandOpen);
  const setOpen = useUIEvents((s) => s.setCommandOpen);
  const setCreateServerOpen = useUIEvents((s) => s.setCreateServerOpen);
  const setCreateWorkspaceOpen = useUIEvents((s) => s.setCreateWorkspaceOpen);
  const setCreateWorkflowOpen = useUIEvents((s) => s.setCreateWorkflowOpen);
  const workflowsAvailable = modules.some(
    (m) => m.key === "workflows" && m.status === "available",
  );
  const marketplaceAvailable = modules.some((m) => m.key === "mcp_marketplace" && m.status === "available");
  const searchAvailable = modules.some((m) => m.key === "search" && m.status === "available");
  const knowledgeAvailable = modules.some((m) => m.key === "knowledge" && m.status === "available");
  const tasksAvailable = modules.some((m) => m.key === "tasks" && m.status === "available");
  const calendarAvailable = modules.some((m) => m.key === "calendar" && m.status === "available");
  const setCreateTaskOpen = useUIEvents((s) => s.setCreateTaskOpen);
  const setFindSlotOpen = useUIEvents((s) => s.setFindSlotOpen);
  const setNotificationsOpen = useUIEvents((s) => s.setNotificationsOpen);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(handle);
  }, [search]);
  const setLastWorkspaceId = useUIStore((s) => s.setLastWorkspaceId);
  const { workspaceId, can } = useWorkspaceContext();
  const workspaces = useWorkspaces();
  const me = useMe();
  const { setTheme } = useTheme();
  const logout = useLogout();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(!useUIEvents.getState().commandOpen);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOpen]);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };
  const term = search.trim();
  const quick = useKnowledgeQuickSearch(workspaceId, debounced, open && knowledgeAvailable);
  const hits = debounced === term ? (quick.data?.hits ?? []) : [];

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
      title="Command palette"
      description="Search pages and actions"
    >
      {/* CommandDialog doesn't provide the cmdk root: without <Command> every item crashes on open. */}
      <Command>
        <CommandInput placeholder="Search pages, workspaces and actions…" value={search} onValueChange={setSearch} />
        <CommandList>
          <CommandEmpty>No results found.</CommandEmpty>
          {searchAvailable && term.length >= 2 && (
            <CommandGroup heading="Search" forceMount>
              <CommandItem
                forceMount
                value={`search everywhere ${term}`}
                onSelect={() => run(() => router.push(`/w/${workspaceId}/search?q=${encodeURIComponent(term)}`))}
              >
                <Search /> Search everywhere for “{term}”
              </CommandItem>
              {hits.slice(0, 5).map((hit) => (
                <CommandItem
                  key={hit.chunk_id}
                  forceMount
                  value={`knowledge ${term} ${hit.chunk_id}`}
                  onSelect={() =>
                    run(() => router.push(`/w/${workspaceId}/knowledge?doc=${encodeURIComponent(hit.document_id)}`))
                  }
                >
                  <BookOpen />
                  <span className="min-w-0 flex-1 truncate">
                    {hit.document_title}
                    <span className="text-muted-foreground"> — {hit.snippet}</span>
                  </span>
                  {hit.location && <CommandShortcut>{hit.location}</CommandShortcut>}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          <CommandGroup heading="Actions">
            {can("mcp.manage") && (
              <CommandItem
                onSelect={() =>
                  run(() => {
                    router.push(`/w/${workspaceId}/mcp-servers`);
                    setCreateServerOpen(true);
                  })
                }
              >
                <Server /> Add MCP server
              </CommandItem>
            )}
            {marketplaceAvailable && (
              <CommandItem
                value="browse mcp marketplace install server"
                onSelect={() => run(() => router.push(`/w/${workspaceId}/mcp-marketplace`))}
              >
                <Store /> Browse MCP marketplace
              </CommandItem>
            )}
            {workflowsAvailable && (
              <CommandItem
                value="new workflow automation"
                onSelect={() =>
                  run(() => {
                    router.push(`/w/${workspaceId}/workflows`);
                    setCreateWorkflowOpen(true);
                  })
                }
              >
                <Workflow /> New workflow
              </CommandItem>
            )}
            {tasksAvailable && (
              <CommandItem
                value="new task to-do"
                onSelect={() =>
                  run(() => {
                    router.push(`/w/${workspaceId}/tasks`);
                    setCreateTaskOpen(true);
                  })
                }
              >
                <ListPlus /> New task
              </CommandItem>
            )}
            {calendarAvailable && (
              <>
                <CommandItem
                  value="open calendar events schedule"
                  onSelect={() => run(() => router.push(`/w/${workspaceId}/calendar`))}
                >
                  <CalendarDays /> Open calendar
                </CommandItem>
                <CommandItem
                  value="find a free slot availability meeting time"
                  onSelect={() =>
                    run(() => {
                      router.push(`/w/${workspaceId}/calendar`);
                      setFindSlotOpen(true);
                    })
                  }
                >
                  <CalendarSearch /> Find a free slot
                </CommandItem>
              </>
            )}
            <CommandItem
              value="notifications inbox bell"
              onSelect={() => run(() => setNotificationsOpen(true))}
            >
              <Bell /> Notifications
            </CommandItem>
            <CommandItem
              onSelect={() => run(() => setCreateWorkspaceOpen(true))}
            >
              <Plus /> Create workspace
            </CommandItem>
            {me.data?.is_platform_admin && (
              <CommandItem
                value="admin panel platform administration super admin"
                onSelect={() => run(() => router.push("/admin"))}
              >
                <ShieldCheck /> Admin panel
              </CommandItem>
            )}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="Navigate">
            {modules.map((module) => (
              <CommandItem
                key={module.key}
                value={`${module.label} ${module.key}`}
                onSelect={() =>
                  run(() => router.push(modulePath(workspaceId, module)))
                }
              >
                <module.icon /> {module.label}
                {module.status === "planned" && (
                  <CommandShortcut>Soon</CommandShortcut>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
          {workspaces.data && workspaces.data.length > 1 && (
            <>
              <CommandSeparator />
              <CommandGroup heading="Switch workspace">
                {workspaces.data
                  .filter((w) => w.id !== workspaceId)
                  .map((w) => (
                    <CommandItem
                      key={w.id}
                      value={`workspace ${w.name} ${w.slug}`}
                      onSelect={() =>
                        run(() => {
                          setLastWorkspaceId(w.id);
                          router.push(`/w/${w.id}`);
                        })
                      }
                    >
                      {w.name}
                      <CommandShortcut className="capitalize">
                        {w.role}
                      </CommandShortcut>
                    </CommandItem>
                  ))}
              </CommandGroup>
            </>
          )}
          <CommandSeparator />
          <CommandGroup heading="Preferences">
            <CommandItem
              value="theme light"
              onSelect={() => run(() => setTheme("light"))}
            >
              <Sun /> Light theme
            </CommandItem>
            <CommandItem
              value="theme dark"
              onSelect={() => run(() => setTheme("dark"))}
            >
              <Moon /> Dark theme
            </CommandItem>
            <CommandItem
              value="theme system"
              onSelect={() => run(() => setTheme("system"))}
            >
              <Monitor /> System theme
            </CommandItem>
            <CommandItem
              value="log out sign out"
              onSelect={() => run(() => logout.mutate())}
            >
              <LogOut /> Log out
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
