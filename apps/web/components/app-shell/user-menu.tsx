"use client";

import { LifeBuoy, LogOut, Settings, ShieldCheck, SunMoon } from "lucide-react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { THEME_OPTIONS, useHydrated } from "@/components/common/theme-toggle";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { User } from "@/lib/api/types";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useLogout } from "./use-logout";
import { useWorkspaceContext } from "./workspace-context";

export function UserAvatar({ user, className }: { user: Pick<User, "full_name" | "email" | "avatar_url">; className?: string }) {
  return (
    <Avatar className={cn("size-7", className)}>
      {user.avatar_url && <AvatarImage src={user.avatar_url} alt="" />}
      <AvatarFallback className="text-[10px] font-medium">{initials(user.full_name || user.email)}</AvatarFallback>
    </Avatar>
  );
}

export function UserMenu({ user, collapsed = false }: { user: User; collapsed?: boolean }) {
  const { workspaceId } = useWorkspaceContext();
  const { theme, setTheme } = useTheme();
  const hydrated = useHydrated();
  const logout = useLogout();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className={cn("h-10 w-full justify-start gap-2 px-2", collapsed && "size-10 justify-center px-0")}
          aria-label="Account menu"
        >
          <UserAvatar user={user} />
          {!collapsed && (
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-sm font-medium">{user.full_name || user.email}</span>
              <span className="block truncate text-[11px] font-normal text-muted-foreground">{user.email}</span>
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate text-sm font-medium">{user.full_name}</span>
          <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`/w/${workspaceId}/settings`}>
            <Settings /> Settings
          </Link>
        </DropdownMenuItem>
        {user.is_platform_admin && (
          <DropdownMenuItem asChild>
            <Link href="/admin">
              <ShieldCheck /> Admin panel
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <SunMoon /> Theme
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={hydrated ? (theme ?? "system") : "system"} onValueChange={setTheme}>
              {THEME_OPTIONS.map((option) => (
                <DropdownMenuRadioItem key={option.value} value={option.value}>
                  <option.icon /> {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem asChild>
          <Link href={`/w/${workspaceId}/help`}>
            <LifeBuoy /> Help & documentation
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" disabled={logout.isPending} onSelect={() => logout.mutate()}>
          <LogOut /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
