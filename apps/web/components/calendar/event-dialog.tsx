"use client";

import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, Check, Clock, ExternalLink, Lock, MapPin, Trash2, Users, X } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { ExecutionStatusBadge } from "@/components/common/status";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import type { CalendarEvent, CalendarEventInput, CalendarSource, Execution, Visibility } from "@/lib/api/types";
import {
  productivityKeys,
  useCreateEvent,
  useDeleteEvent,
  useTimeZone,
  useUpdateEvent,
} from "@/lib/productivity-queries";
import { useApproval } from "@/lib/queries";
import { addDays, civilOf, formatInZone, timeOf, zonedToInstant } from "@/lib/tz";
import { safeExternalUrl } from "@/components/tasks/task-shared";
import { allDayDays, SOURCE_STYLE } from "./calendar-utils";

export interface EventDraft {
  date: string;
  start: string;
  end: string;
  endDate?: string;
  allDay?: boolean;
}

export function EventDialog({
  open,
  onOpenChange,
  event,
  draft,
  allEvents = [],
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  event?: CalendarEvent | null;
  draft?: EventDraft | null;
  allEvents?: CalendarEvent[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {open &&
          (event && !event.editable ? (
            <EventDetails event={event} allEvents={allEvents} done={() => onOpenChange(false)} />
          ) : (
            <EventForm
              key={event?.id ?? "new"}
              event={event ?? null}
              draft={draft ?? null}
              allEvents={allEvents}
              done={() => onOpenChange(false)}
            />
          ))}
      </DialogContent>
    </Dialog>
  );
}

function ConflictNote({ event, allEvents }: { event: CalendarEvent; allEvents: CalendarEvent[] }) {
  if (!event.conflicts_with.length) return null;
  const names = event.conflicts_with.map((id) => allEvents.find((e) => e.id === id)?.title).filter(Boolean);
  return (
    <Alert className="border-warning/40">
      <AlertTriangle className="text-warning" />
      <AlertTitle>Overlaps {event.conflicts_with.length === 1 ? "another event" : `${event.conflicts_with.length} events`}</AlertTitle>
      {names.length > 0 && <AlertDescription className="break-words">{names.join(", ")}</AlertDescription>}
    </Alert>
  );
}

function whenLabel(event: CalendarEvent, tz: string) {
  if (event.all_day) {
    const { first, last } = allDayDays(event);
    const fmt = (d: string) =>
      new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
    return first === last ? `${fmt(first)} · All day` : `${fmt(first)} – ${fmt(last)} · All day`;
  }
  const sameDay = civilOf(event.start, tz) === civilOf(event.end, tz);
  const start = formatInZone(event.start, tz, { dateStyle: "medium", timeStyle: "short" });
  const end = sameDay
    ? formatInZone(event.end, tz, { timeStyle: "short" })
    : formatInZone(event.end, tz, { dateStyle: "medium", timeStyle: "short" });
  return `${start} – ${end}`;
}

function EventDetails({ event, allEvents, done }: { event: CalendarEvent; allEvents: CalendarEvent[]; done: () => void }) {
  const tz = useTimeZone();
  const url = safeExternalUrl(event.url);
  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle className="break-words">{event.title || "(No title)"}</DialogTitle>
        <DialogDescription className="flex items-center gap-1.5">
          <span aria-hidden className={`size-2 rounded-full ${SOURCE_STYLE[event.source].dot}`} />
          {SOURCE_STYLE[event.source].label} · read-only here
        </DialogDescription>
      </DialogHeader>
      <ul className="space-y-2 text-sm">
        <li className="flex items-start gap-2">
          <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /> {whenLabel(event, tz)}
        </li>
        {event.location && (
          <li className="flex items-start gap-2 break-words">
            <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /> {event.location}
          </li>
        )}
      </ul>
      {event.description && <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">{event.description}</p>}
      <ConflictNote event={event} allEvents={allEvents} />
      <DialogFooter>
        {url && (
          <Button variant="outline" asChild>
            <a href={url} target="_blank" rel="noopener noreferrer">
              Open in Google Calendar <ExternalLink />
            </a>
          </Button>
        )}
        <Button onClick={done}>Close</Button>
      </DialogFooter>
    </div>
  );
}

function EventForm({
  event,
  draft,
  allEvents,
  done,
}: {
  event: CalendarEvent | null;
  draft: EventDraft | null;
  allEvents: CalendarEvent[];
  done: () => void;
}) {
  const { workspaceId } = useWorkspaceContext();
  const tz = useTimeZone();
  const qc = useQueryClient();
  const create = useCreateEvent(workspaceId);
  const update = useUpdateEvent(workspaceId);
  const remove = useDeleteEvent(workspaceId);
  const approval = useApproval(workspaceId);
  const ids = {
    title: useId(),
    startDate: useId(),
    startTime: useId(),
    endDate: useId(),
    endTime: useId(),
    allDay: useId(),
    location: useId(),
    description: useId(),
  };

  const initialAllDay = event?.all_day ?? draft?.allDay ?? false;
  const allDayRange = event?.all_day ? allDayDays(event) : null;
  const [title, setTitle] = useState(event?.title ?? "");
  const [allDay, setAllDay] = useState(initialAllDay);
  const [startDate, setStartDate] = useState(
    allDayRange?.first ?? (event ? civilOf(event.start, tz) : (draft?.date ?? civilOf(new Date(), tz))),
  );
  const [startTime, setStartTime] = useState(event && !event.all_day ? timeOf(event.start, tz) : (draft?.start ?? "09:00"));
  const [endDate, setEndDate] = useState(
    allDayRange?.last ?? (event ? civilOf(event.end, tz) : (draft?.endDate ?? draft?.date ?? civilOf(new Date(), tz))),
  );
  const [endTime, setEndTime] = useState(event && !event.all_day ? timeOf(event.end, tz) : (draft?.end ?? "10:00"));
  const [location, setLocation] = useState(event?.location ?? "");
  const [description, setDescription] = useState(event?.description ?? "");
  const [visibility, setVisibility] = useState<Visibility>(event?.visibility ?? "private");
  const [target, setTarget] = useState<CalendarSource>("omnidesk");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pending = create.isPending || update.isPending;

  const settleExecution = (exec: Execution) => {
    setExecution(exec);
    if (exec.status === "succeeded") {
      toast.success("Event added to Google Calendar");
      void qc.invalidateQueries({ queryKey: productivityKeys.calendarAll(workspaceId) });
      done();
    } else if (exec.status === "rejected") {
      toast("The Google Calendar event was not created");
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Give the event a title.";
    if (!startDate) next.startDate = "Pick a start date.";
    if (!endDate) next.endDate = "Pick an end date.";
    let start: Date | null = null;
    let end: Date | null = null;
    if (startDate && endDate) {
      if (allDay) {
        start = zonedToInstant(startDate, "00:00", tz);
        end = zonedToInstant(addDays(endDate, 1), "00:00", tz);
        if (endDate < startDate) next.endDate = "The end date can't be before the start.";
      } else {
        start = zonedToInstant(startDate, startTime || "00:00", tz);
        end = zonedToInstant(endDate, endTime || "00:00", tz);
        if (end <= start) next.endTime = "The event must end after it starts.";
      }
    }
    setErrors(next);
    if (Object.keys(next).length || !start || !end) return;
    const body: CalendarEventInput = {
      title: title.trim(),
      description: description.trim(),
      location: location.trim(),
      start: allDay ? `${startDate}T00:00:00Z` : start.toISOString(),
      end: allDay ? `${addDays(endDate, 1)}T00:00:00Z` : end.toISOString(),
      all_day: allDay,
      visibility,
    };
    setFormError(null);
    const onError = (error: unknown) => setFormError(errorMessage(error));
    if (event) {
      update.mutate({ id: event.id, ...body }, { onSuccess: () => (toast.success("Event saved"), done()), onError });
      return;
    }
    create.mutate(
      { ...body, target },
      {
        onSuccess: (res) => {
          if ("execution" in res) settleExecution(res.execution);
          else {
            toast.success("Event created");
            done();
          }
        },
        onError,
      },
    );
  };

  if (execution && execution.status !== "succeeded") {
    return (
      <div className="space-y-4">
        <DialogHeader>
          <DialogTitle>Add to Google Calendar</DialogTitle>
          <DialogDescription className="break-words">“{title}” goes through your Google Calendar connection.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <ExecutionStatusBadge status={execution.status} />
        </div>
        {execution.status === "pending_approval" && (
          <Alert className="border-warning/40">
            <Clock className="text-warning" />
            <AlertTitle>Waiting for your approval</AlertTitle>
            <AlertDescription>
              Creating events in Google Calendar requires approval under this workspace&apos;s policy. Approve to create
              it now, or reject to cancel.
            </AlertDescription>
          </Alert>
        )}
        {execution.status === "failed" && (
          <Alert variant="destructive">
            <AlertTitle>Google Calendar couldn&apos;t create the event</AlertTitle>
            <AlertDescription>{execution.error?.message ?? "The action failed."}</AlertDescription>
          </Alert>
        )}
        {(approval.approve.isError || approval.reject.isError) && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(approval.approve.error ?? approval.reject.error)}
          </p>
        )}
        <DialogFooter>
          {execution.status === "pending_approval" ? (
            <>
              <Button
                variant="outline"
                disabled={approval.reject.isPending || approval.approve.isPending}
                onClick={() => approval.reject.mutate(execution.id, { onSuccess: settleExecution })}
              >
                {approval.reject.isPending ? <Spinner /> : <X />} Reject
              </Button>
              <Button
                disabled={approval.approve.isPending || approval.reject.isPending}
                onClick={() => approval.approve.mutate(execution.id, { onSuccess: settleExecution })}
              >
                {approval.approve.isPending ? <Spinner /> : <Check />} Approve
              </Button>
            </>
          ) : (
            <Button onClick={done}>Close</Button>
          )}
        </DialogFooter>
      </div>
    );
  }

  return (
    <>
      <form onSubmit={submit} noValidate className="space-y-4">
        <DialogHeader>
          <DialogTitle>{event ? "Edit event" : "New event"}</DialogTitle>
          <DialogDescription>Times are in your time zone ({tz}).</DialogDescription>
        </DialogHeader>
        {event && <ConflictNote event={event} allEvents={allEvents} />}

        <Field data-invalid={Boolean(errors.title) || undefined}>
          <FieldLabel htmlFor={ids.title}>Title</FieldLabel>
          <Input
            id={ids.title}
            value={title}
            maxLength={300}
            onChange={(e) => setTitle(e.target.value)}
            aria-invalid={Boolean(errors.title) || undefined}
            autoFocus={!event}
          />
          {errors.title && <FieldError>{errors.title}</FieldError>}
        </Field>

        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={ids.allDay}>All day</Label>
          <Switch id={ids.allDay} checked={allDay} onCheckedChange={setAllDay} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field data-invalid={Boolean(errors.startDate) || undefined}>
            <FieldLabel htmlFor={ids.startDate}>Start date</FieldLabel>
            <Input
              id={ids.startDate}
              type="date"
              value={startDate}
              onChange={(e) => {
                const value = e.target.value;
                if (endDate === startDate || endDate < value) setEndDate(value);
                setStartDate(value);
              }}
            />
            {errors.startDate && <FieldError>{errors.startDate}</FieldError>}
          </Field>
          {!allDay && (
            <Field>
              <FieldLabel htmlFor={ids.startTime}>Start time</FieldLabel>
              <Input id={ids.startTime} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </Field>
          )}
          <Field data-invalid={Boolean(errors.endDate) || undefined}>
            <FieldLabel htmlFor={ids.endDate}>End date</FieldLabel>
            <Input id={ids.endDate} type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            {errors.endDate && <FieldError>{errors.endDate}</FieldError>}
          </Field>
          {!allDay && (
            <Field data-invalid={Boolean(errors.endTime) || undefined}>
              <FieldLabel htmlFor={ids.endTime}>End time</FieldLabel>
              <Input id={ids.endTime} type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
              {errors.endTime && <FieldError>{errors.endTime}</FieldError>}
            </Field>
          )}
        </div>

        <Field>
          <FieldLabel htmlFor={ids.location}>Location</FieldLabel>
          <Input id={ids.location} value={location} maxLength={500} onChange={(e) => setLocation(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.description}>Description</FieldLabel>
          <Textarea id={ids.description} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>

        {!event && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Add to</legend>
            <RadioGroup value={target} onValueChange={(v) => setTarget(v as CalendarSource)} className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  { value: "omnidesk", title: "OmniDesk calendar", hint: "Saved here right away." },
                  { value: "google", title: "Google Calendar", hint: "Through your connection; may need approval." },
                ] as const
              ).map((o) => (
                <Label
                  key={o.value}
                  className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 font-normal has-[[data-state=checked]]:border-brand/50 has-[[data-state=checked]]:bg-brand/5"
                >
                  <RadioGroupItem value={o.value} className="mt-0.5" />
                  <span className="space-y-0.5">
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      <span aria-hidden className={`size-2 rounded-full ${SOURCE_STYLE[o.value].dot}`} /> {o.title}
                    </span>
                    <span className="block text-xs text-muted-foreground">{o.hint}</span>
                  </span>
                </Label>
              ))}
            </RadioGroup>
          </fieldset>
        )}

        {target === "omnidesk" && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Who can see it</legend>
            <RadioGroup value={visibility} onValueChange={(v) => setVisibility(v as Visibility)} className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  { value: "private", icon: Lock, title: "Only me" },
                  { value: "workspace", icon: Users, title: "Everyone in the workspace" },
                ] as const
              ).map((o) => (
                <Label
                  key={o.value}
                  className="flex cursor-pointer items-center gap-2 rounded-md border p-2.5 font-normal has-[[data-state=checked]]:border-brand/50 has-[[data-state=checked]]:bg-brand/5"
                >
                  <RadioGroupItem value={o.value} />
                  <o.icon className="size-3.5" aria-hidden /> <span className="text-sm">{o.title}</span>
                </Label>
              ))}
            </RadioGroup>
          </fieldset>
        )}

        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {event ? (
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
              {pending ? <Spinner /> : <CalendarDays />} {event ? "Save event" : "Create event"}
            </Button>
          </div>
        </DialogFooter>
      </form>
      {event && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title="Delete this event?"
          description={<span className="break-words">“{event.title}” will be removed from the OmniDesk calendar.</span>}
          confirmLabel="Delete event"
          destructive
          pending={remove.isPending}
          onConfirm={() =>
            remove.mutate(event.id, {
              onSuccess: () => {
                toast.success("Event deleted");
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
