"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RoleBadge } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { isApiError } from "@/lib/api/client";
import { invitationApi } from "@/lib/api/endpoints";
import { errorMessage } from "@/lib/api/errors";
import { formatDate } from "@/lib/format";
import { qk, useInvitationPreview, useMe } from "@/lib/queries";
import { useUIStore } from "@/lib/stores/ui";
import { AuthCard, FormAlert } from "./auth-ui";

export function AcceptInvitation({ token }: { token: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const preview = useInvitationPreview(token);
  const me = useMe();
  const setLastWorkspaceId = useUIStore((s) => s.setLastWorkspaceId);
  const next = encodeURIComponent(`/invite/${token}`);

  const accept = useMutation({
    mutationFn: () => invitationApi.accept(token),
    onSuccess: (workspace) => {
      queryClient.invalidateQueries({ queryKey: qk.workspaces });
      setLastWorkspaceId(workspace.id);
      router.replace(`/w/${workspace.id}`);
    },
  });

  if (preview.isPending) {
    return (
      <AuthCard title="Loading invitation">
        <div className="space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </AuthCard>
    );
  }

  if (preview.isError) {
    return (
      <AuthCard title="Invitation unavailable" description={errorMessage(preview.error)}>
        <Button asChild variant="outline" className="w-full">
          <Link href="/app">Go to OmniDesk</Link>
        </Button>
      </AuthCard>
    );
  }

  const invite = preview.data;
  const signedOut = me.isError && isApiError(me.error) && me.error.status === 401;
  const emailMismatch = me.data && me.data.email.toLowerCase() !== invite.email.toLowerCase();

  return (
    <AuthCard title={`Join ${invite.workspace_name}`} description={`${invite.inviter_name} invited you to collaborate on OmniDesk.`}>
      <div className="space-y-4">
        <dl className="space-y-2 rounded-md border bg-muted/30 p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">Workspace</dt>
            <dd className="flex items-center gap-1.5 font-medium">
              <Users className="size-3.5" aria-hidden /> {invite.workspace_name}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">Role</dt>
            <dd>
              <RoleBadge role={invite.role} />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">Sent to</dt>
            <dd className="truncate font-medium">{invite.email}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">Expires</dt>
            <dd>{formatDate(invite.expires_at)}</dd>
          </div>
        </dl>

        {accept.isError && <FormAlert>{errorMessage(accept.error)}</FormAlert>}

        {me.isPending ? (
          <Skeleton className="h-8 w-full" />
        ) : signedOut ? (
          <div className="grid gap-2">
            <Button asChild>
              <Link href={`/login?next=${next}`}>Sign in to accept</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/register?next=${next}`}>Create an account</Link>
            </Button>
          </div>
        ) : me.isError ? (
          <FormAlert>{errorMessage(me.error)}</FormAlert>
        ) : emailMismatch ? (
          <FormAlert>
            You&apos;re signed in as <span className="font-medium">{me.data?.email}</span>, but this invitation was sent to{" "}
            <span className="font-medium">{invite.email}</span>. Sign in with that address to accept.
          </FormAlert>
        ) : (
          <Button className="w-full" onClick={() => accept.mutate()} disabled={accept.isPending}>
            {accept.isPending && <Spinner />}
            Accept invitation
          </Button>
        )}
      </div>
    </AuthCard>
  );
}
