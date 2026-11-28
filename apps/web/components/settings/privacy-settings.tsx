"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { PasswordInput } from "@/components/auth/auth-ui";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { downloadFile } from "@/lib/api/client";
import { meApi } from "@/lib/api/endpoints";
import { errorMessage, hasCode } from "@/lib/api/errors";
import { useMe } from "@/lib/queries";
import { useUIStore } from "@/lib/stores/ui";
import { SettingsCard } from "./settings-card";

export function PrivacySettings() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe();
  const setLastWorkspaceId = useUIStore((s) => s.setLastWorkspaceId);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState("");

  const exportData = useMutation({
    mutationFn: () => downloadFile("/me/export", "omnidesk-export.json"),
    onSuccess: () => toast.success("Your export is downloading"),
    onError: (error) => toast.error(errorMessage(error)),
  });

  const deleteAccount = useMutation({
    mutationFn: () => meApi.deleteAccount({ confirm: "DELETE", password: me.data?.has_password ? password : undefined }),
    onSuccess: () => {
      setLastWorkspaceId(null);
      queryClient.clear();
      toast.success("Your account was deleted");
      router.replace("/");
    },
  });

  return (
    <div className="space-y-6">
      <SettingsCard
        title="Export your data"
        description="Download a JSON file with your profile, memberships and the data of workspaces you own. Credentials are never included."
        footer={
          <Button variant="outline" onClick={() => exportData.mutate()} disabled={exportData.isPending}>
            {exportData.isPending ? <Spinner /> : <Download />} Download export
          </Button>
        }
      />
      <SettingsCard
        danger
        title="Delete account"
        description="Permanently deletes your account, your personal workspace and team workspaces where you're the only member. This can't be undone."
        footer={
          <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
            Delete account
          </Button>
        }
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          setDeleteOpen(open);
          if (!open) {
            setPassword("");
            deleteAccount.reset();
          }
        }}
        title="Delete your account?"
        description="You'll be signed out everywhere, and your data will be removed according to our retention policy."
        confirmText="DELETE"
        confirmLabel="Delete my account"
        destructive
        pending={deleteAccount.isPending}
        error={
          deleteAccount.isError
            ? hasCode(deleteAccount.error, "invalid_credentials")
              ? "That password is incorrect."
              : errorMessage(deleteAccount.error)
            : undefined
        }
        onConfirm={() => deleteAccount.mutate()}
      >
        {me.data?.has_password && (
          <Field>
            <FieldLabel htmlFor="delete-password">Your password</FieldLabel>
            <PasswordInput id="delete-password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
      </ConfirmDialog>
    </div>
  );
}
