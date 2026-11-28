"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LogOut, MailPlus, Trash2, UserMinus, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { UserAvatar } from "@/components/app-shell/user-menu";
import { PERMISSION_REASONS, useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { DisabledReason, PermissionButton } from "@/components/common/guard";
import { PageHeader, Section } from "@/components/common/page-header";
import { RelativeTime } from "@/components/common/relative-time";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { RoleBadge } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage, hasCode } from "@/lib/api/errors";
import type { Invitation, InvitableRole, Member, Role } from "@/lib/api/types";
import { formatDate } from "@/lib/format";
import { formatLimit } from "@/lib/plans";
import {
  useInvitations,
  useInvite,
  useMe,
  useMembers,
  useRemoveMember,
  useRevokeInvitation,
  useUpdateMember,
} from "@/lib/queries";
import { useUIStore } from "@/lib/stores/ui";

const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Full control, including billing and deleting the workspace",
  admin: "Manage members, MCP servers, tool policies and approvals",
  member: "Use the workspace and run enabled tools",
  viewer: "Read-only access",
};

export function TeamPage() {
  const { workspace, workspaceId, can } = useWorkspaceContext();
  const me = useMe();
  const members = useMembers(workspaceId);
  const invitations = useInvitations(workspaceId, can("members.invite") && workspace.type === "team");
  const [inviteOpen, setInviteOpen] = useState(false);
  const memberLimit = workspace.limits.members_per_workspace;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Team Workspace"
        description="Manage who can access this workspace and what they can do."
        actions={
          <>
            <span className="text-xs text-muted-foreground tabular-nums">
              {members.data?.length ?? workspace.member_count} / {formatLimit(memberLimit)} members
            </span>
            <PermissionButton
              permission="members.invite"
              disabledReason={workspace.type === "personal" ? "Personal workspaces can't have other members. Create a team workspace to collaborate." : null}
              onClick={() => setInviteOpen(true)}
            >
              <MailPlus /> Invite people
            </PermissionButton>
          </>
        }
      />
      {workspace.type === "personal" && (
        <div className="rounded-md border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          This is your personal workspace. To collaborate, create a team workspace from the workspace switcher.
        </div>
      )}

      <Section title="Members">
        {members.isPending || me.isPending ? (
          <TableSkeleton rows={3} columns={4} />
        ) : members.isError ? (
          <ErrorState error={members.error} onRetry={() => members.refetch()} />
        ) : (
          <MembersTable members={members.data} currentUserId={me.data?.id ?? ""} />
        )}
      </Section>

      {can("members.invite") && workspace.type === "team" && (
        <Section title="Pending invitations" description="Invitations expire automatically. Revoke one to invalidate its link.">
          {invitations.isPending ? (
            <TableSkeleton rows={2} columns={4} />
          ) : invitations.isError ? (
            <ErrorState error={invitations.error} onRetry={() => invitations.refetch()} />
          ) : invitations.data.length === 0 ? (
            <EmptyState icon={MailPlus} title="No pending invitations" />
          ) : (
            <InvitationsTable invitations={invitations.data} />
          )}
        </Section>
      )}

      <Section title="Roles">
        <dl className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(ROLE_DESCRIPTIONS) as Role[]).map((role) => (
            <div key={role} className="flex items-start gap-3 rounded-lg border p-3">
              <RoleBadge role={role} />
              <dd className="text-sm text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} />
    </div>
  );
}

function MembersTable({ members, currentUserId }: { members: Member[]; currentUserId: string }) {
  const router = useRouter();
  const { workspace, workspaceId, can } = useWorkspaceContext();
  const updateMember = useUpdateMember(workspaceId);
  const removeMember = useRemoveMember(workspaceId);
  const setLastWorkspaceId = useUIStore((s) => s.setLastWorkspaceId);
  const [removing, setRemoving] = useState<Member | null>(null);
  const myRole = workspace.role;
  const canManage = can("members.manage");

  if (members.length === 0) return <EmptyState icon={Users} title="No members" />;

  const roleOptions: Role[] = myRole === "owner" ? ["owner", "admin", "member", "viewer"] : ["admin", "member", "viewer"];
  const isSelf = removing?.user_id === currentUserId;

  return (
    <>
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-60">Member</TableHead>
              <TableHead className="min-w-36">Role</TableHead>
              <TableHead className="hidden md:table-cell">Joined</TableHead>
              <TableHead className="w-24">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.map((member) => {
              const self = member.user_id === currentUserId;
              const protectedOwner = member.role === "owner" && myRole !== "owner";
              const roleReason = !canManage
                ? PERMISSION_REASONS["members.manage"]
                : protectedOwner
                  ? "Only an owner can change another owner's role."
                  : null;
              return (
                <TableRow key={member.user_id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <UserAvatar user={member} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {member.full_name || member.email}
                          {self && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span>}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">{member.email}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    {canManage && !protectedOwner ? (
                      <Select
                        value={member.role}
                        onValueChange={(role) =>
                          updateMember.mutate(
                            { userId: member.user_id, role: role as Role },
                            {
                              onSuccess: () => toast.success(`${member.full_name || member.email} is now ${role}`),
                              onError: (error) => toast.error(errorMessage(error)),
                            },
                          )
                        }
                      >
                        <SelectTrigger size="sm" className="w-32" aria-label={`Role for ${member.email}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {roleOptions.map((role) => (
                            <SelectItem key={role} value={role} className="capitalize">
                              {role.charAt(0).toUpperCase() + role.slice(1)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <DisabledReason reason={roleReason}>
                        <RoleBadge role={member.role} />
                      </DisabledReason>
                    )}
                  </TableCell>
                  <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                    <RelativeTime value={member.joined_at} />
                  </TableCell>
                  <TableCell className="text-right">
                    {self ? (
                      workspace.type === "team" && (
                        <Button variant="ghost" size="sm" onClick={() => setRemoving(member)}>
                          <LogOut /> Leave
                        </Button>
                      )
                    ) : canManage && !protectedOwner ? (
                      <Button variant="ghost" size="icon-sm" aria-label={`Remove ${member.email}`} onClick={() => setRemoving(member)}>
                        <UserMinus />
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={isSelf ? `Leave ${workspace.name}?` : `Remove ${removing?.full_name || removing?.email}?`}
        description={
          isSelf
            ? "You'll lose access to this workspace immediately. An admin will need to invite you again."
            : "They'll lose access to this workspace immediately. Their past activity stays in the audit log."
        }
        confirmLabel={isSelf ? "Leave workspace" : "Remove member"}
        destructive
        pending={removeMember.isPending}
        error={
          removeMember.isError
            ? hasCode(removeMember.error, "last_owner")
              ? "You're the last owner. Make someone else an owner before leaving."
              : errorMessage(removeMember.error)
            : undefined
        }
        onConfirm={() => {
          if (!removing) return;
          removeMember.mutate(removing.user_id, {
            onSuccess: () => {
              if (isSelf) {
                setLastWorkspaceId(null);
                toast.success(`You left ${workspace.name}`);
                router.replace("/app");
              } else {
                toast.success("Member removed");
              }
              setRemoving(null);
            },
          });
        }}
      />
    </>
  );
}

function InvitationsTable({ invitations }: { invitations: Invitation[] }) {
  const { workspaceId } = useWorkspaceContext();
  const revoke = useRevokeInvitation(workspaceId);
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-56">Email</TableHead>
            <TableHead>Role</TableHead>
            <TableHead className="hidden md:table-cell">Invited by</TableHead>
            <TableHead className="hidden sm:table-cell">Expires</TableHead>
            <TableHead className="w-12">
              <span className="sr-only">Revoke</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {invitations.map((invitation) => (
            <TableRow key={invitation.id}>
              <TableCell className="text-sm">{invitation.email}</TableCell>
              <TableCell>
                <RoleBadge role={invitation.role} />
              </TableCell>
              <TableCell className="hidden text-xs md:table-cell">
                {typeof invitation.invited_by === "string"
                  ? invitation.invited_by
                  : (invitation.invited_by?.full_name ?? invitation.invited_by?.email ?? "—")}
              </TableCell>
              <TableCell className="hidden text-xs text-muted-foreground sm:table-cell">{formatDate(invitation.expires_at)}</TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Revoke invitation for ${invitation.email}`}
                  disabled={revoke.isPending}
                  onClick={() =>
                    revoke.mutate(invitation.id, {
                      onSuccess: () => toast.success("Invitation revoked"),
                      onError: (error) => toast.error(errorMessage(error)),
                    })
                  }
                >
                  <Trash2 />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const inviteSchema = z.object({
  email: z.email("Enter a valid email address"),
  role: z.enum(["admin", "member", "viewer"]),
});

function InviteDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">{open && <InviteForm onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function InviteForm({ onDone }: { onDone: () => void }) {
  const { workspaceId, workspace } = useWorkspaceContext();
  const invite = useInvite(workspaceId);
  const form = useForm<z.infer<typeof inviteSchema>>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: "", role: "member" },
  });
  const role = useWatch({ control: form.control, name: "role" });

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit((values) =>
        invite.mutate(values, {
          onSuccess: (inv) => {
            toast.success(`Invitation sent to ${inv.email}`);
            onDone();
          },
          onError: (error) => {
            if (hasCode(error, "already_member")) form.setError("email", { message: errorMessage(error) });
          },
        }),
      )}
      className="space-y-4"
    >
      <DialogHeader>
        <DialogTitle>Invite to {workspace.name}</DialogTitle>
        <DialogDescription>We&apos;ll email them a link to join. It expires automatically.</DialogDescription>
      </DialogHeader>
      <FieldGroup className="gap-4">
        <Field data-invalid={Boolean(form.formState.errors.email)}>
          <FieldLabel htmlFor="invite-email">Email</FieldLabel>
          <Input id="invite-email" type="email" autoFocus aria-invalid={Boolean(form.formState.errors.email)} {...form.register("email")} />
          <FieldError errors={[form.formState.errors.email]} />
        </Field>
        <Field>
          <FieldLabel htmlFor="invite-role">Role</FieldLabel>
          <Select value={role} onValueChange={(v) => form.setValue("role", v as InvitableRole)}>
            <SelectTrigger id="invite-role" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(["admin", "member", "viewer"] as const).map((r) => (
                <SelectItem key={r} value={r}>
                  {r.charAt(0).toUpperCase() + r.slice(1)} — <span className="text-muted-foreground">{ROLE_DESCRIPTIONS[r]}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {invite.isError && !hasCode(invite.error, "already_member") && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(invite.error)}
          </p>
        )}
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={invite.isPending}>
          {invite.isPending && <Spinner />}
          Send invitation
        </Button>
      </DialogFooter>
    </form>
  );
}
