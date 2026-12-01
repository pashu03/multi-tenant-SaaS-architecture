"use client";

import {
  LogOut,
  Monitor,
  Moon,
  Plus,
  Server,
  Store,
  Sun,
  Workflow,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useEffect } from "react";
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
import { modulePath, type ResolvedModule } from "@/lib/nav";
import { useWorkspaces } from "@/lib/queries";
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
  const setLastWorkspaceId = useUIStore((s) => s.setLastWorkspaceId);
  const { workspaceId, can } = useWorkspaceContext();
  const workspaces = useWorkspaces();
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

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Command palette"
      description="Search pages and actions"
    >
      {/* CommandDialog doesn't provide the cmdk root: without <Command> every item crashes on open. */}
      <Command>
        <CommandInput placeholder="Search pages, workspaces and actions…" />
        <CommandList>
          <CommandEmpty>No results found.</CommandEmpty>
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
            <CommandItem
              onSelect={() => run(() => setCreateWorkspaceOpen(true))}
            >
              <Plus /> Create workspace
            </CommandItem>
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
