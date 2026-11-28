"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { PERMISSION_REASONS, useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PermissionButton } from "@/components/common/guard";
import { RoleBadge } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { fieldErrorMap, isApiError } from "@/lib/api/client";
import { errorMessage, hasCode } from "@/lib/api/errors";
import { formatDate } from "@/lib/format";
import { useDeleteWorkspace, useUpdateWorkspace } from "@/lib/queries";
import { useUIStore } from "@/lib/stores/ui";
import { SettingsCard } from "./settings-card";

const schema = z.object({
  name: z.string().trim().min(2, "Use at least 2 characters").max(80, "Use at most 80 characters"),
  slug: z
    .string()
    .trim()
    .min(3, "Use at least 3 characters")
    .max(48, "Use at most 48 characters")
    // Mirrors the backend rule: lowercase letters, digits and dashes; no leading/trailing dash.
    .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "Lowercase letters, numbers and dashes; can't start or end with a dash"),
});
type Values = z.infer<typeof schema>;

export function WorkspaceSettings() {
  const router = useRouter();
  const { workspace, workspaceId, can } = useWorkspaceContext();
  const update = useUpdateWorkspace(workspaceId);
  const remove = useDeleteWorkspace(workspaceId);
  const setLastWorkspaceId = useUIStore((s) => s.setLastWorkspaceId);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const canUpdate = can("workspace.update");

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: { name: workspace.name, slug: workspace.slug },
  });
  const errors = form.formState.errors;

  return (
    <div className="space-y-6">
      <form
        noValidate
        onSubmit={form.handleSubmit((values) =>
          update.mutate(values, {
            onSuccess: () => toast.success("Workspace updated"),
            onError: (error) => {
              if (hasCode(error, "slug_taken")) {
                form.setError("slug", { message: errorMessage(error) });
                return;
              }
              const fields = isApiError(error) ? fieldErrorMap(error) : {};
              const mapped = (["name", "slug"] as const).filter((key) => fields[key]);
              mapped.forEach((key) => form.setError(key, { message: fields[key] }));
              if (mapped.length === 0) toast.error(errorMessage(error));
            },
          }),
        )}
      >
        <SettingsCard
          title="Workspace"
          description={
            <>
              {workspace.type === "personal" ? "Personal workspace" : "Team workspace"} · created {formatDate(workspace.created_at)} · your
              role: <RoleBadge role={workspace.role} />
            </>
          }
          footer={
            <PermissionButton permission="workspace.update" type="submit" disabled={update.isPending || !form.formState.isDirty}>
              {update.isPending && <Spinner />}
              Save changes
            </PermissionButton>
          }
        >
          <FieldGroup className="gap-4">
            <Field data-invalid={Boolean(errors.name)}>
              <FieldLabel htmlFor="ws-name">Name</FieldLabel>
              <Input id="ws-name" disabled={!canUpdate} aria-invalid={Boolean(errors.name)} {...form.register("name")} />
              <FieldError errors={[errors.name]} />
            </Field>
            <Field data-invalid={Boolean(errors.slug)}>
              <FieldLabel htmlFor="ws-slug">Slug</FieldLabel>
              <Input id="ws-slug" disabled={!canUpdate} className="font-mono" aria-invalid={Boolean(errors.slug)} {...form.register("slug")} />
              <FieldDescription>{canUpdate ? "A short, unique identifier for this workspace." : PERMISSION_REASONS["workspace.update"]}</FieldDescription>
              <FieldError errors={[errors.slug]} />
            </Field>
          </FieldGroup>
        </SettingsCard>
      </form>

      <SettingsCard
        danger
        title="Delete workspace"
        description={
          workspace.type === "personal"
            ? "Personal workspaces can't be deleted. Delete your account from Data & privacy to remove it."
            : "Permanently deletes this workspace with its MCP servers, credentials, tool registry and history for every member."
        }
        footer={
          workspace.type === "team" ? (
            <PermissionButton permission="workspace.delete" variant="destructive" onClick={() => setDeleteOpen(true)}>
              Delete workspace
            </PermissionButton>
          ) : (
            <Button variant="destructive" disabled>
              Delete workspace
            </Button>
          )
        }
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete ${workspace.name}?`}
        description="This can't be undone. All members lose access immediately and stored credentials are destroyed."
        confirmText={workspace.slug}
        confirmLabel="Delete workspace"
        destructive
        pending={remove.isPending}
        error={remove.isError ? errorMessage(remove.error) : undefined}
        onConfirm={() =>
          remove.mutate(workspace.slug, {
            onSuccess: () => {
              setLastWorkspaceId(null);
              toast.success(`${workspace.name} deleted`);
              router.replace("/app");
            },
          })
        }
      />
    </div>
  );
}
