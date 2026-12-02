"use client";

import { ExternalLink, Lock, Trash2, Users } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { RelativeTime } from "@/components/common/relative-time";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, hasCode } from "@/lib/api/errors";
import type { Task, TaskInput, TaskPriority, TaskStatus, Visibility } from "@/lib/api/types";
import { useCreateTask, useDeleteTask, useTimeZone, useUpdateTask } from "@/lib/productivity-queries";
import { useMe, useMembers } from "@/lib/queries";
import { civilOf, formatInZone, timeOf, zonedToInstant } from "@/lib/tz";
import { safeExternalUrl, SOURCE_INFO, TASK_PRIORITIES, TASK_STATUSES } from "./task-shared";

type Reminder = "none" | "at_due" | "1h" | "1d" | "custom";

const UNASSIGNED = "__none__";

export function TaskDialog({
  open,
  onOpenChange,
  task,
  defaults,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Editing an existing task; omit to create one. */
  task?: Task | null;
  defaults?: Partial<Pick<Task, "status">>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {open && <TaskForm key={task?.id ?? "new"} task={task ?? null} defaults={defaults} done={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function initialReminder(task: Task | null): Reminder {
  if (!task?.remind_at) return "none";
  if (!task.due_at) return "custom";
  const diff = new Date(task.due_at).getTime() - new Date(task.remind_at).getTime();
  if (diff === 0) return "at_due";
  if (diff === 3_600_000) return "1h";
  if (diff === 86_400_000) return "1d";
  return "custom";
}

function TaskForm({ task, defaults, done }: { task: Task | null; defaults?: Partial<Pick<Task, "status">>; done: () => void }) {
  const { workspaceId, can } = useWorkspaceContext();
  const tz = useTimeZone();
  const me = useMe();
  const members = useMembers(workspaceId, can("members.read"));
  const create = useCreateTask(workspaceId);
  const update = useUpdateTask(workspaceId);
  const remove = useDeleteTask(workspaceId);
  const ids = {
    title: useId(),
    description: useId(),
    status: useId(),
    priority: useId(),
    dueDate: useId(),
    dueTime: useId(),
    reminder: useId(),
    remindDate: useId(),
    remindTime: useId(),
    assignee: useId(),
  };

  const [title, setTitle] = useState(task?.title ?? "");
  const [description, setDescription] = useState(task?.description ?? "");
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? defaults?.status ?? "todo");
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? "medium");
  const [dueDate, setDueDate] = useState(task?.due_at ? civilOf(task.due_at, tz) : "");
  const [dueTime, setDueTime] = useState(task?.due_at ? timeOf(task.due_at, tz) : "");
  const [reminder, setReminder] = useState<Reminder>(initialReminder(task));
  const [remindDate, setRemindDate] = useState(task?.remind_at ? civilOf(task.remind_at, tz) : "");
  const [remindTime, setRemindTime] = useState(task?.remind_at ? timeOf(task.remind_at, tz) : "09:00");
  const [assignee, setAssignee] = useState<string>(task?.assignee?.id ?? UNASSIGNED);
  const [visibility, setVisibility] = useState<Visibility>(task?.visibility ?? "private");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const currentAssignee = task?.assignee ?? null;
  const assigneeOptions = useMemo(() => {
    const options = new Map<string, string>();
    for (const m of members.data ?? []) options.set(m.user_id, m.full_name || m.email);
    if (me.data && !options.has(me.data.id)) options.set(me.data.id, `${me.data.full_name || me.data.email} (me)`);
    else if (me.data) options.set(me.data.id, `${options.get(me.data.id)} (me)`);
    if (currentAssignee && !options.has(currentAssignee.id)) options.set(currentAssignee.id, currentAssignee.full_name);
    return [...options.entries()];
  }, [members.data, me.data, currentAssignee]);

  const pending = create.isPending || update.isPending;
  const sourceUrl = task ? safeExternalUrl(task.source.url) : null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Give the task a title.";
    if (dueTime && !dueDate) next.dueDate = "Pick a due date for that time.";
    if (reminder !== "none" && reminder !== "custom" && !dueDate) next.reminder = "Set a due date first, or pick a custom reminder.";
    if (reminder === "custom" && !remindDate) next.remindDate = "Pick a reminder date.";
    setErrors(next);
    if (Object.keys(next).length) return;

    const due = dueDate ? zonedToInstant(dueDate, dueTime || "23:59", tz) : null;
    let remind: Date | null = null;
    if (reminder === "custom") remind = zonedToInstant(remindDate, remindTime || "09:00", tz);
    else if (due && reminder === "at_due") remind = due;
    else if (due && reminder === "1h") remind = new Date(due.getTime() - 3_600_000);
    else if (due && reminder === "1d") remind = new Date(due.getTime() - 86_400_000);

    const body: TaskInput = {
      title: title.trim(),
      description: description.trim(),
      status,
      priority,
      due_at: due ? due.toISOString() : null,
      remind_at: remind ? remind.toISOString() : null,
      assignee_id: assignee === UNASSIGNED ? null : assignee,
      visibility,
    };
    setFormError(null);
    const onError = (error: unknown) => {
      if (hasCode(error, "invalid_assignee")) setErrors({ assignee: errorMessage(error) });
      else setFormError(errorMessage(error));
    };
    if (task) {
      update.mutate({ id: task.id, ...body }, { onSuccess: () => (toast.success("Task saved"), done()), onError });
    } else {
      create.mutate({ ...body, source: { type: "manual" } }, { onSuccess: () => (toast.success("Task created"), done()), onError });
    }
  };

  return (
    <>
    <form onSubmit={submit} noValidate className="space-y-4">
      <DialogHeader>
        <DialogTitle>{task ? "Edit task" : "New task"}</DialogTitle>
        <DialogDescription>
          {task ? (
            <>
              Created by {task.created_by?.full_name ?? "a former member"} <RelativeTime value={task.created_at} />
              {task.completed_at && (
                <>
                  {" "}· completed <RelativeTime value={task.completed_at} />
                </>
              )}
            </>
          ) : (
            `Dates and times are in your time zone (${tz}).`
          )}
        </DialogDescription>
      </DialogHeader>

      <Field data-invalid={Boolean(errors.title) || undefined}>
        <FieldLabel htmlFor={ids.title}>Title</FieldLabel>
        <Input
          id={ids.title}
          value={title}
          maxLength={300}
          onChange={(e) => setTitle(e.target.value)}
          aria-invalid={Boolean(errors.title) || undefined}
          autoFocus={!task}
        />
        {errors.title && <FieldError>{errors.title}</FieldError>}
      </Field>

      <Field>
        <FieldLabel htmlFor={ids.description}>Description</FieldLabel>
        <Textarea id={ids.description} value={description} rows={3} onChange={(e) => setDescription(e.target.value)} />
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={ids.status}>Status</FieldLabel>
          <Select value={status} onValueChange={(v) => setStatus(v as TaskStatus)}>
            <SelectTrigger id={ids.status} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TASK_STATUSES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.priority}>Priority</FieldLabel>
          <Select value={priority} onValueChange={(v) => setPriority(v as TaskPriority)}>
            <SelectTrigger id={ids.priority} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TASK_PRIORITIES.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field data-invalid={Boolean(errors.dueDate) || undefined}>
          <FieldLabel htmlFor={ids.dueDate}>Due date</FieldLabel>
          <Input id={ids.dueDate} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          {errors.dueDate && <FieldError>{errors.dueDate}</FieldError>}
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.dueTime}>Due time</FieldLabel>
          <Input id={ids.dueTime} type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
          <FieldDescription>Optional — end of day if empty.</FieldDescription>
        </Field>
      </div>

      <Field data-invalid={Boolean(errors.reminder) || undefined}>
        <FieldLabel htmlFor={ids.reminder}>Reminder</FieldLabel>
        <Select value={reminder} onValueChange={(v) => setReminder(v as Reminder)}>
          <SelectTrigger id={ids.reminder} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No reminder</SelectItem>
            <SelectItem value="at_due">When it&apos;s due</SelectItem>
            <SelectItem value="1h">1 hour before</SelectItem>
            <SelectItem value="1d">1 day before</SelectItem>
            <SelectItem value="custom">Pick a date and time…</SelectItem>
          </SelectContent>
        </Select>
        <FieldDescription>You (or the assignee) get a notification once, by email too if enabled.</FieldDescription>
        {errors.reminder && <FieldError>{errors.reminder}</FieldError>}
      </Field>
      {reminder === "custom" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.remindDate) || undefined}>
            <FieldLabel htmlFor={ids.remindDate}>Reminder date</FieldLabel>
            <Input id={ids.remindDate} type="date" value={remindDate} onChange={(e) => setRemindDate(e.target.value)} />
            {errors.remindDate && <FieldError>{errors.remindDate}</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.remindTime}>Reminder time</FieldLabel>
            <Input id={ids.remindTime} type="time" value={remindTime} onChange={(e) => setRemindTime(e.target.value)} />
          </Field>
        </div>
      )}

      <Field data-invalid={Boolean(errors.assignee) || undefined}>
        <FieldLabel htmlFor={ids.assignee}>Assignee</FieldLabel>
        <Select value={assignee} onValueChange={setAssignee}>
          <SelectTrigger id={ids.assignee} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
            {assigneeOptions.map(([id, name]) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {errors.assignee && <FieldError>{errors.assignee}</FieldError>}
      </Field>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Who can see it</legend>
        <RadioGroup value={visibility} onValueChange={(v) => setVisibility(v as Visibility)} className="grid gap-2 sm:grid-cols-2">
          {(
            [
              { value: "private", icon: Lock, title: "Private", hint: "You and the assignee." },
              { value: "workspace", icon: Users, title: "Workspace", hint: "Everyone in this workspace." },
            ] as const
          ).map((o) => (
            <Label
              key={o.value}
              className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 font-normal has-[[data-state=checked]]:border-brand/50 has-[[data-state=checked]]:bg-brand/5"
            >
              <RadioGroupItem value={o.value} className="mt-0.5" />
              <span className="space-y-0.5">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <o.icon className="size-3.5" aria-hidden /> {o.title}
                </span>
                <span className="block text-xs text-muted-foreground">{o.hint}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
      </fieldset>

      {task && task.source.type !== "manual" && (
        <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          Source: {task.source.label || SOURCE_INFO[task.source.type]?.label}
          {sourceUrl && (
            <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">
              Open <ExternalLink className="size-3" aria-hidden />
            </a>
          )}
        </p>
      )}
      {task?.remind_at && reminder !== "none" && (
        <p className="text-xs text-muted-foreground">
          Current reminder: {formatInZone(task.remind_at, tz, { dateStyle: "medium", timeStyle: "short" })}
        </p>
      )}

      {formError && (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      )}

      <DialogFooter className="gap-2 sm:justify-between">
        {task ? (
          <Button type="button" variant="ghost" className="text-danger" onClick={() => setConfirmDelete(true)}>
            <Trash2 /> Delete
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={done}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending && <Spinner />} {task ? "Save task" : "Create task"}
          </Button>
        </div>
      </DialogFooter>
    </form>

      {task && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title="Delete this task?"
          description={<span className="break-words">“{task.title}” will be deleted for everyone who can see it.</span>}
          confirmLabel="Delete task"
          destructive
          pending={remove.isPending}
          onConfirm={() =>
            remove.mutate(task.id, {
              onSuccess: () => {
                toast.success("Task deleted");
                setConfirmDelete(false);
                done();
              },
              onError: (error) => toast.error(errorMessage(error)),
            })
          }
        />
      )}
    </>
  );
}
