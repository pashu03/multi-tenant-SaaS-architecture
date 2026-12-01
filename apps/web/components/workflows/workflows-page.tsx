"use client";

import {
  AlertTriangle,
  CalendarClock,
  Download,
  FileUp,
  Hand,
  MoreHorizontal,
  Play,
  Plus,
  Trash2,
  Webhook,
  Workflow as WorkflowIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PageHeader, Section } from "@/components/common/page-header";
import { RelativeTime } from "@/components/common/relative-time";
import { CardGridSkeleton, EmptyState, ErrorState } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { isApiError } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import type { TriggerKind, WorkflowSummary, WorkflowTemplate } from "@/lib/api/types";
import { useUIEvents } from "@/lib/stores/ui";
import { cn } from "@/lib/utils";
import {
  useCreateWorkflow,
  useDeleteWorkflow,
  useImportWorkflow,
  useStartWorkflowRun,
  useUpdateWorkflow,
  useWorkflows,
  useWorkflowTemplates,
} from "@/lib/workflow-queries";
import { RunStatusPill } from "./run-view";
import { downloadWorkflow } from "./workflow-dialogs";

const TRIGGER_ICON: Record<TriggerKind, typeof Hand> = { manual: Hand, schedule: CalendarClock, webhook: Webhook };

export function WorkflowsPage() {
  const { workspaceId } = useWorkspaceContext();
  const router = useRouter();
  const workflows = useWorkflows(workspaceId);
  const [creating, setCreating] = useState<{ template?: WorkflowTemplate } | null>(null);
  const importer = useImportWorkflow(workspaceId);
  const fileInput = useRef<HTMLInputElement>(null);
  const forbidden = workflows.isError && isApiError(workflows.error) && workflows.error.status === 403;
  // Also opened from the command palette ("New workflow").
  const createRequested = useUIEvents((s) => s.createWorkflowOpen);
  const setCreateRequested = useUIEvents((s) => s.setCreateWorkflowOpen);

  const importFile = async (file: File) => {
    let document: unknown;
    try {
      document = JSON.parse(await file.text());
    } catch {
      toast.error("That file isn't valid JSON.");
      return;
    }
    importer.mutate(document, {
      onSuccess: (detail) => {
        toast.success(`Imported ${detail.name}. It starts turned off.`);
        router.push(`/w/${workspaceId}/workflows/${detail.id}`);
      },
      onError: (error) => toast.error(errorMessage(error)),
    });
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Workflow Automation"
        description="Automations that run on their own: a trigger, then steps across your apps, AI, HTTP calls and approvals. They run as you, with your own connected accounts, and ask before anything risky."
        actions={
          !forbidden && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept="application/json,.json"
                className="sr-only"
                aria-label="Import workflow file"
                tabIndex={-1}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void importFile(file);
                }}
              />
              <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={importer.isPending}>
                {importer.isPending ? <Spinner /> : <FileUp />} Import
              </Button>
              <Button onClick={() => setCreating({})}>
                <Plus /> New workflow
              </Button>
            </>
          )
        }
      />

      {workflows.isPending ? (
        <CardGridSkeleton count={3} />
      ) : forbidden ? (
        <EmptyState
          icon={WorkflowIcon}
          title="Workflows need member access"
          description="Viewers can't create or run workflows in this workspace. Ask an admin to change your role."
        />
      ) : workflows.isError ? (
        <ErrorState error={workflows.error} onRetry={() => workflows.refetch()} />
      ) : workflows.data.length === 0 ? (
        <EmptyState
          icon={WorkflowIcon}
          title="No workflows yet"
          description="Start from a template below or build one from scratch. New workflows start turned off until you're ready."
          action={
            <Button onClick={() => setCreating({})}>
              <Plus /> New workflow
            </Button>
          }
        />
      ) : (
        <Section title="Your workflows" description="Only you can see and run these: they act with your own accounts.">
          <ul className="divide-y rounded-xl border bg-card">
            {workflows.data.map((w) => (
              <WorkflowRow key={w.id} workflow={w} />
            ))}
          </ul>
        </Section>
      )}

      {!forbidden && <TemplateGallery onPick={(template) => setCreating({ template })} />}

      <NewWorkflowDialog
        open={creating !== null || createRequested}
        template={creating?.template}
        onOpenChange={(open) => {
          if (open) return;
          setCreating(null);
          setCreateRequested(false);
        }}
      />
    </div>
  );
}

function WorkflowRow({ workflow }: { workflow: WorkflowSummary }) {
  const { workspaceId } = useWorkspaceContext();
  const router = useRouter();
  const update = useUpdateWorkflow(workspaceId);
  const remove = useDeleteWorkflow(workspaceId);
  const start = useStartWorkflowRun(workspaceId);
  const [confirming, setConfirming] = useState(false);
  const Icon = TRIGGER_ICON[workflow.trigger_kind] ?? Hand;
  const href = `/w/${workspaceId}/workflows/${workflow.id}`;

  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <Link href={href} className="block truncate font-medium hover:underline">
            {workflow.name}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{workflow.trigger_summary}</p>
          {workflow.last_error && (
            <p role="status" className="mt-1 flex items-start gap-1 text-xs text-warning">
              <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden />
              {workflow.last_error}
            </p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {!workflow.valid && <Pill tone="danger">Needs fixes</Pill>}
            {workflow.last_run ? (
              <>
                <RunStatusPill status={workflow.last_run.status} />
                <span className="text-xs text-muted-foreground">
                  last run <RelativeTime value={workflow.last_run.created_at} />
                </span>
              </>
            ) : (
              <span className="text-xs text-muted-foreground">Never run</span>
            )}
            {workflow.enabled && workflow.next_run_at && (
              <span className="text-xs text-muted-foreground">
                · next <RelativeTime value={workflow.next_run_at} />
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 sm:shrink-0">
        <label className="flex items-center gap-2 text-sm" htmlFor={`wf-on-${workflow.id}`}>
          <Switch
            id={`wf-on-${workflow.id}`}
            checked={workflow.enabled}
            disabled={update.isPending}
            aria-label={`${workflow.name} turned ${workflow.enabled ? "on" : "off"}`}
            onCheckedChange={(enabled) =>
              update.mutate(
                { workflowId: workflow.id, body: { enabled } },
                {
                  onSuccess: () => toast.success(enabled ? `${workflow.name} is on` : `${workflow.name} is off`),
                  onError: (error) =>
                    toast.error(
                      isApiError(error) && error.code === "workflow_invalid"
                        ? "Open the workflow and fix its problems before turning it on."
                        : errorMessage(error),
                    ),
                },
              )
            }
          />
          <span className="w-6 text-muted-foreground">{workflow.enabled ? "On" : "Off"}</span>
        </label>
        <Button size="sm" variant="outline" asChild>
          <Link href={href}>Open</Link>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`More actions for ${workflow.name}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={start.isPending}
              onSelect={() =>
                start.mutate(
                  { workflowId: workflow.id },
                  {
                    onSuccess: (run) => {
                      toast.success("Run started");
                      router.push(`${href}/runs/${run.id}`);
                    },
                    onError: (error) =>
                      toast.error(
                        isApiError(error) && error.code === "workflow_invalid"
                          ? "Open the workflow and fix its problems before running it."
                          : errorMessage(error),
                      ),
                  },
                )
              }
            >
              <Play /> Run now
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void downloadWorkflow(workspaceId, workflow.id, workflow.name)}>
              <Download /> Export
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Delete ${workflow.name}?`}
        description="Its runs, versions and stored secrets are deleted. Actions it already ran stay in Execution History."
        confirmLabel="Delete"
        destructive
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(workflow.id, {
            onSuccess: () => {
              toast.success("Workflow deleted");
              setConfirming(false);
            },
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </li>
  );
}

function TemplateGallery({ onPick }: { onPick: (template: WorkflowTemplate) => void }) {
  const { workspaceId } = useWorkspaceContext();
  const templates = useWorkflowTemplates(workspaceId);
  return (
    <Section title="Start from a template" description="Templates use portable actions, so they work with your own connected apps.">
      {templates.isPending ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
      ) : templates.isError ? (
        <ErrorState error={templates.error} onRetry={() => templates.refetch()} compact />
      ) : templates.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No templates available.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {templates.data.map((t) => (
            <li key={t.key}>
              <button
                type="button"
                onClick={() => onPick(t)}
                className="flex h-full w-full flex-col rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
              >
                <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <WorkflowIcon className="size-4.5" aria-hidden />
                </span>
                <span className="mt-3 font-medium">{t.name}</span>
                <span className="mt-1 text-sm text-muted-foreground">{t.description}</span>
                <span className="mt-auto flex flex-wrap gap-1 pt-3">
                  {t.apps.map((app) => (
                    <Pill key={app}>{app}</Pill>
                  ))}
                  <Pill>
                    {t.graph.nodes.length} step{t.graph.nodes.length === 1 ? "" : "s"}
                  </Pill>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function NewWorkflowDialog({
  open,
  template,
  onOpenChange,
}: {
  open: boolean;
  template?: WorkflowTemplate;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <NewWorkflowForm key={template?.key ?? "blank"} template={template} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function NewWorkflowForm({ template, onDone }: { template?: WorkflowTemplate; onDone: () => void }) {
  const { workspaceId } = useWorkspaceContext();
  const router = useRouter();
  const create = useCreateWorkflow(workspaceId);
  const [name, setName] = useState(template?.name ?? "");
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        create.mutate(
          { name: name.trim(), description: template?.description, template_key: template?.key },
          {
            onSuccess: (detail) => {
              toast.success(`${detail.name} created`);
              onDone();
              router.push(`/w/${workspaceId}/workflows/${detail.id}`);
            },
            onError: (error) => toast.error(errorMessage(error)),
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{template ? `New workflow from “${template.name}”` : "New workflow"}</DialogTitle>
        <DialogDescription>
          {template
            ? `${template.description} Uses ${template.apps.join(", ") || "no apps"}.`
            : "Starts with a manual trigger. Add steps in the editor."}{" "}
          It starts turned off.
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="wf-new-name">Name</FieldLabel>
        <Input id="wf-new-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoFocus
          placeholder="e.g. Weekly dev report" />
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim() || create.isPending} className={cn(create.isPending && "cursor-wait")}>
          {create.isPending && <Spinner />} Create workflow
        </Button>
      </DialogFooter>
    </form>
  );
}
