"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { errorMessage } from "@/lib/api/errors";
import { useCreateWorkspace } from "@/lib/queries";
import { useUIEvents, useUIStore } from "@/lib/stores/ui";

const schema = z.object({ name: z.string().trim().min(2, "Use at least 2 characters").max(80, "Use at most 80 characters") });

export function CreateWorkspaceDialog() {
  const open = useUIEvents((s) => s.createWorkspaceOpen);
  const setOpen = useUIEvents((s) => s.setCreateWorkspaceOpen);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">{open && <CreateWorkspaceForm onDone={() => setOpen(false)} />}</DialogContent>
    </Dialog>
  );
}

function CreateWorkspaceForm({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const create = useCreateWorkspace();
  const setLastWorkspaceId = useUIStore((s) => s.setLastWorkspaceId);
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { name: "" } });

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit(({ name }) =>
        create.mutate(name, {
          onSuccess: (workspace) => {
            toast.success(`Workspace “${workspace.name}” created`);
            setLastWorkspaceId(workspace.id);
            onDone();
            router.push(`/w/${workspace.id}`);
          },
        }),
      )}
      className="space-y-4"
    >
      <DialogHeader>
        <DialogTitle>Create a team workspace</DialogTitle>
        <DialogDescription>
          Workspaces keep their own members, credentials, MCP servers and history fully separate.
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={Boolean(form.formState.errors.name)}>
        <FieldLabel htmlFor="workspace-name">Workspace name</FieldLabel>
        <Input id="workspace-name" autoFocus placeholder="Acme Engineering" aria-invalid={Boolean(form.formState.errors.name)} {...form.register("name")} />
        <FieldDescription>You can rename it later.</FieldDescription>
        <FieldError errors={[form.formState.errors.name]} />
      </Field>
      {create.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(create.error)}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending && <Spinner />}
          Create workspace
        </Button>
      </DialogFooter>
    </form>
  );
}
