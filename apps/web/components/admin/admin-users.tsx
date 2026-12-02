"use client";

import { Search, Users } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import type { AdminUser, AdminUserStatus } from "@/lib/api/types";
import { useAdminUsers, useSetUserActive } from "@/lib/admin-queries";
import { formatDate, relativeTime } from "@/lib/format";
import { ReasonDialog } from "./reason-dialog";

const STATUS_OPTIONS: { value: AdminUserStatus | "all"; label: string }[] = [
  { value: "all", label: "Everyone" },
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
  { value: "admin", label: "Administrators" },
  { value: "unverified", label: "Unverified email" },
];

export function AdminUsers({ selfId }: { selfId: string }) {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const [status, setStatus] = useState<AdminUserStatus | "all">("all");
  const list = useAdminUsers(q, status === "all" ? "" : status);
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const [target, setTarget] = useState<AdminUser | null>(null);
  const setActive = useSetUserActive();
  const searchId = useId();

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <Field className="flex-1">
          <FieldLabel htmlFor={searchId} className="sr-only">
            Search users
          </FieldLabel>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id={searchId}
              className="pl-8"
              placeholder="Search by email or name"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </Field>
        <Select value={status} onValueChange={(v) => setStatus(v as AdminUserStatus | "all")}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Status filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {list.isPending ? (
        <TableSkeleton rows={6} columns={4} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={Users} title="No users found" description={q ? "Try another search." : undefined} />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead className="hidden sm:table-cell">Status</TableHead>
                <TableHead className="hidden text-right md:table-cell">Workspaces</TableHead>
                <TableHead className="hidden lg:table-cell">Last sign-in</TableHead>
                <TableHead className="w-28">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="max-w-0 min-w-36">
                    <span className="block truncate font-medium">{u.full_name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{u.email}</span>
                    <span className="mt-1 flex flex-wrap gap-1 sm:hidden">
                      <UserPills user={u} />
                    </span>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <span className="flex flex-wrap gap-1">
                      <UserPills user={u} />
                    </span>
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{u.workspaces}</TableCell>
                  <TableCell className="hidden lg:table-cell" title={`Joined ${formatDate(u.created_at)}`}>
                    {u.last_login_at ? relativeTime(u.last_login_at) : "Never"}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="xs"
                      variant={u.is_active ? "outline" : "default"}
                      disabled={u.id === selfId || (u.is_active && u.is_platform_admin)}
                      title={
                        u.id === selfId
                          ? "You can't suspend your own account"
                          : u.is_active && u.is_platform_admin
                            ? "Remove platform-admin rights first"
                            : undefined
                      }
                      aria-label={`${u.is_active ? "Suspend" : "Reactivate"} ${u.email}`}
                      onClick={() => {
                        setActive.reset();
                        setTarget(u);
                      }}
                    >
                      {u.is_active ? "Suspend" : "Reactivate"}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {list.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="outline" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            {list.isFetchingNextPage && <Spinner />} Load more
          </Button>
        </div>
      )}

      <ReasonDialog
        open={target !== null}
        onOpenChange={(open) => !open && setTarget(null)}
        title={target?.is_active ? `Suspend ${target.email}?` : `Reactivate ${target?.email ?? ""}?`}
        description={
          target?.is_active
            ? "They are signed out on every device and can't sign in until reactivated. Their workspaces and data are kept."
            : "They can sign in again."
        }
        confirmLabel={target?.is_active ? "Suspend account" : "Reactivate account"}
        destructive={target?.is_active}
        pending={setActive.isPending}
        error={setActive.isError ? errorMessage(setActive.error) : null}
        onSubmit={(reason) => {
          if (!target) return;
          setActive.mutate(
            { id: target.id, active: !target.is_active, reason },
            {
              onSuccess: (u) => {
                setTarget(null);
                toast.success(u.is_active ? `${u.email} can sign in again.` : `${u.email} is suspended.`);
              },
            },
          );
        }}
      />
    </div>
  );
}

function UserPills({ user }: { user: AdminUser }) {
  return (
    <>
      {user.is_active ? <Pill tone="success">Active</Pill> : <Pill tone="danger">Suspended</Pill>}
      {user.is_platform_admin && <Pill tone="brand">Admin</Pill>}
      {!user.email_verified && <Pill tone="warning">Unverified</Pill>}
    </>
  );
}
