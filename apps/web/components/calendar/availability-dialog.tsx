"use client";

import { CalendarSearch } from "lucide-react";
import { useId, useState } from "react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Toggle } from "@/components/ui/toggle";
import { errorMessage } from "@/lib/api/errors";
import type { AvailabilityResult } from "@/lib/api/types";
import { useAvailability, useTimeZone } from "@/lib/productivity-queries";
import { addDays, civilOf, formatCivil, formatInZone, timeOf, todayCivil } from "@/lib/tz";
import type { EventDraft } from "./event-dialog";

const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function AvailabilityDialog({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (draft: EventDraft) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">{open && <AvailabilityBody onPick={onPick} />}</DialogContent>
    </Dialog>
  );
}

function durationLabel(minutes: number) {
  if (minutes < 60) return `${minutes} minutes`;
  const h = minutes / 60;
  return Number.isInteger(h) ? `${h} hour${h === 1 ? "" : "s"}` : `${h} hours`;
}

function AvailabilityBody({ onPick }: { onPick: (draft: EventDraft) => void }) {
  const { workspaceId } = useWorkspaceContext();
  const tz = useTimeZone();
  const find = useAvailability(workspaceId);
  const today = todayCivil(tz);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(addDays(today, 6));
  const [duration, setDuration] = useState(30);
  const [from, setFrom] = useState("09:00");
  const [to, setTo] = useState("18:00");
  const [weekdays, setWeekdays] = useState<number[]>([0, 1, 2, 3, 4]);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AvailabilityResult | null>(null);
  const ids = { start: useId(), end: useId(), duration: useId(), from: useId(), to: useId() };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!startDate || !endDate || endDate < startDate) return setError("Pick a valid date range.");
    if (from >= to) return setError("Working hours must end after they start.");
    if (weekdays.length === 0) return setError("Pick at least one weekday.");
    setError(null);
    setResult(null);
    find.mutate(
      {
        start_date: startDate,
        end_date: endDate,
        duration_minutes: duration,
        working_hours: { start: from, end: to },
        weekdays,
        sources: ["omnidesk", "google"],
      },
      { onSuccess: setResult },
    );
  };

  const slotZone = result?.timezone || tz;
  const grouped = new Map<string, AvailabilityResult["slots"]>();
  for (const slot of result?.slots ?? []) {
    const day = civilOf(slot.start, tz);
    grouped.set(day, [...(grouped.get(day) ?? []), slot]);
  }

  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle>Find a free slot</DialogTitle>
        <DialogDescription>
          Checks your OmniDesk events and connected Google Calendar and lists the first free times. Pick one to create
          an event.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="space-y-3" noValidate>
        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel htmlFor={ids.start}>From</FieldLabel>
            <Input id={ids.start} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.end}>To</FieldLabel>
            <Input id={ids.end} type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.from}>Working hours start</FieldLabel>
            <Input id={ids.from} type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.to}>Working hours end</FieldLabel>
            <Input id={ids.to} type="time" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor={ids.duration}>Duration</FieldLabel>
          <Select value={String(duration)} onValueChange={(v) => setDuration(Number(v))}>
            <SelectTrigger id={ids.duration} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DURATIONS.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {durationLabel(d)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">Days</legend>
          <div className="flex flex-wrap gap-1">
            {WEEKDAYS.map((label, index) => (
              <Toggle
                key={label}
                size="sm"
                variant="outline"
                pressed={weekdays.includes(index)}
                onPressedChange={(on) =>
                  setWeekdays((prev) => (on ? [...prev, index].sort() : prev.filter((d) => d !== index)))
                }
                aria-label={label}
              >
                {label}
              </Toggle>
            ))}
          </div>
        </fieldset>
        {error && <FieldError>{error}</FieldError>}
        <div className="flex justify-end">
          <Button type="submit" disabled={find.isPending}>
            {find.isPending ? <Spinner /> : <CalendarSearch />} Find slots
          </Button>
        </div>
      </form>

      {find.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(find.error)}</AlertDescription>
        </Alert>
      )}

      {result && result.slots.length === 0 && (
        <p className="text-sm text-muted-foreground">No free slots in that range. Try more days or a shorter duration.</p>
      )}

      {result && result.slots.length > 0 && (
        <div className="space-y-3" aria-label="Free slots" role="group">
          {slotZone !== tz && (
            <p className="text-xs text-muted-foreground">Shown in your time zone ({tz}).</p>
          )}
          {[...grouped.entries()].map(([day, slots]) => (
            <div key={day} className="space-y-1.5">
              <h3 className="text-xs font-medium text-muted-foreground">
                {formatCivil(day, { weekday: "long", month: "short", day: "numeric" })}
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {slots.map((slot) => {
                  const label = `${formatInZone(slot.start, tz, { hour: "numeric", minute: "2-digit" })} – ${formatInZone(slot.end, tz, { hour: "numeric", minute: "2-digit" })}`;
                  return (
                    <Button
                      key={slot.start}
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        onPick({
                          date: civilOf(slot.start, tz),
                          endDate: civilOf(slot.end, tz),
                          start: timeOf(slot.start, tz),
                          end: timeOf(slot.end, tz),
                        })
                      }
                    >
                      {label}
                    </Button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
