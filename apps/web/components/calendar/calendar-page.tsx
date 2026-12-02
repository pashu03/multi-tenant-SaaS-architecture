"use client";

import { AlertTriangle, CalendarSearch, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { Pill } from "@/components/common/status";
import { ErrorState } from "@/components/common/states";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { CalendarEvent, CalendarSourceStatus } from "@/lib/api/types";
import { useCalendarEvents, useTimeZone } from "@/lib/productivity-queries";
import { useUIEvents } from "@/lib/stores/ui";
import { addDays, formatCivil, formatTime, todayCivil, zonedToInstant } from "@/lib/tz";
import { cn } from "@/lib/utils";
import { AvailabilityDialog } from "./availability-dialog";
import {
  type CalendarView,
  HOUR_PX,
  layoutDay,
  occursOn,
  shiftAnchor,
  SOURCE_STYLE,
  visibleRange,
} from "./calendar-utils";
import { EventDialog, type EventDraft } from "./event-dialog";

const VIEWS: CalendarView[] = ["day", "week", "month"];
const isCivil = (v: string | null): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));

export function CalendarPage() {
  const { workspaceId } = useWorkspaceContext();
  const tz = useTimeZone();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view: CalendarView = VIEWS.includes(params.get("view") as CalendarView) ? (params.get("view") as CalendarView) : "week";
  const today = todayCivil(tz);
  const anchor = isCivil(params.get("date")) ? (params.get("date") as string) : today;
  const range = useMemo(() => visibleRange(view, anchor), [view, anchor]);
  const startIso = useMemo(() => zonedToInstant(range.start, "00:00", tz).toISOString(), [range.start, tz]);
  const endIso = useMemo(() => zonedToInstant(range.end, "00:00", tz).toISOString(), [range.end, tz]);
  const events = useCalendarEvents(workspaceId, startIso, endIso);
  const list = useMemo(() => events.data?.events ?? [], [events.data]);
  const google = events.data?.sources.find((s) => s.source === "google");
  const conflicts = list.filter((e) => e.conflicts_with.length > 0).length;

  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [creating, setCreating] = useState(false);
  const findOpen = useUIEvents((s) => s.findSlotOpen);
  const setFindOpen = useUIEvents((s) => s.setFindSlotOpen);

  const navigate = useCallback(
    (next: { view?: CalendarView; date?: string }) => {
      const q = new URLSearchParams(params.toString());
      if (next.view) q.set("view", next.view);
      if (next.date) q.set("date", next.date);
      router.replace(`${pathname}?${q.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );

  const newEvent = (d: EventDraft) => {
    setDraft(d);
    setCreating(true);
  };

  const title =
    view === "day"
      ? formatCivil(anchor, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
      : view === "week"
        ? `${formatCivil(range.start, { month: "short", day: "numeric" })} – ${formatCivil(addDays(range.end, -1), { month: "short", day: "numeric", year: "numeric" })}`
        : formatCivil(anchor, { month: "long", year: "numeric" });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Calendar"
        description={`Your OmniDesk events and connected Google Calendar, in ${tz}.`}
        actions={
          <>
            <Button variant="outline" onClick={() => setFindOpen(true)}>
              <CalendarSearch /> Find a free slot
            </Button>
            <Button onClick={() => newEvent({ date: anchor, start: "09:00", end: "10:00" })}>
              <Plus /> New event
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => navigate({ date: today })}>
            Today
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Previous ${view}`} onClick={() => navigate({ date: shiftAnchor(view, anchor, -1) })}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Next ${view}`} onClick={() => navigate({ date: shiftAnchor(view, anchor, 1) })}>
            <ChevronRight />
          </Button>
        </div>
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold" aria-live="polite">
          {title}
        </h2>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={view}
          onValueChange={(v) => v && navigate({ view: v as CalendarView })}
          aria-label="Calendar view"
        >
          <ToggleGroupItem value="day">Day</ToggleGroupItem>
          <ToggleGroupItem value="week">Week</ToggleGroupItem>
          <ToggleGroupItem value="month">Month</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <span aria-hidden className={`size-2 rounded-full ${SOURCE_STYLE.omnidesk.dot}`} /> OmniDesk
        </span>
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <span aria-hidden className={`size-2 rounded-full ${SOURCE_STYLE.google.dot}`} /> Google Calendar
        </span>
        {google && <GoogleStatus status={google} workspaceId={workspaceId} />}
        {conflicts > 0 && (
          <Pill tone="warning" icon={AlertTriangle}>
            {conflicts === 1 ? "1 event overlaps another" : `${conflicts} events overlap`}
          </Pill>
        )}
        {events.isFetching && !events.isPending && <span className="text-muted-foreground">Refreshing…</span>}
      </div>

      {events.isError ? (
        <ErrorState error={events.error} onRetry={() => events.refetch()} />
      ) : events.isPending ? (
        <Skeleton className="h-[28rem] w-full rounded-lg" aria-label="Loading calendar" />
      ) : view === "month" ? (
        <MonthGrid
          days={range.days}
          anchor={anchor}
          today={today}
          events={list}
          tz={tz}
          onOpen={setSelected}
          onDay={(day) => navigate({ view: "day", date: day })}
          onCreate={(day) => newEvent({ date: day, start: "09:00", end: "10:00" })}
        />
      ) : (
        <TimeGrid
          days={range.days}
          today={today}
          events={list}
          tz={tz}
          onOpen={setSelected}
          onCreate={(day, hour) =>
            newEvent({
              date: day,
              start: `${String(hour).padStart(2, "0")}:00`,
              end: hour === 23 ? "23:59" : `${String(hour + 1).padStart(2, "0")}:00`,
            })
          }
        />
      )}

      <EventDialog open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)} event={selected} allEvents={list} />
      <EventDialog open={creating} onOpenChange={setCreating} draft={draft} allEvents={list} />
      <AvailabilityDialog
        open={findOpen}
        onOpenChange={setFindOpen}
        onPick={(d) => {
          setFindOpen(false);
          newEvent(d);
        }}
      />
    </div>
  );
}

function GoogleStatus({ status, workspaceId }: { status: CalendarSourceStatus; workspaceId: string }) {
  if (status.status === "ok") return <Pill tone="success">Google Calendar connected</Pill>;
  if (status.status === "not_connected")
    return (
      <Link
        href={`/w/${workspaceId}/applications?app=google_calendar`}
        className="inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline"
      >
        Google Calendar not connected — connect it
      </Link>
    );
  return (
    <Pill tone="danger" icon={AlertTriangle} title={status.error ?? undefined}>
      Google Calendar unavailable{status.error ? `: ${status.error}` : ""}
    </Pill>
  );
}

function eventLabel(e: CalendarEvent, tz: string) {
  const when = e.all_day ? "all day" : `${formatTime(e.start, tz)} to ${formatTime(e.end, tz)}`;
  const conflict = e.conflicts_with.length ? `, overlaps ${e.conflicts_with.length} other event${e.conflicts_with.length > 1 ? "s" : ""}` : "";
  return `${e.title || "(No title)"}, ${when}, ${SOURCE_STYLE[e.source].label}${conflict}`;
}

function EventChip({ event, tz, onOpen, compact = false }: { event: CalendarEvent; tz: string; onOpen: () => void; compact?: boolean }) {
  const conflict = event.conflicts_with.length > 0;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      aria-label={eventLabel(event, tz)}
      data-source={event.source}
      data-conflict={conflict || undefined}
      className={cn(
        "flex w-full min-w-0 items-center gap-1 rounded border px-1 py-0.5 text-left text-[11px] leading-tight",
        SOURCE_STYLE[event.source].block,
        conflict && "ring-1 ring-warning",
      )}
    >
      {conflict && <AlertTriangle className="size-3 shrink-0 text-warning" aria-hidden />}
      {!compact && !event.all_day && <span className="shrink-0 text-muted-foreground tabular-nums">{formatTime(event.start, tz)}</span>}
      <span className="min-w-0 truncate font-medium">{event.title || "(No title)"}</span>
    </button>
  );
}

function MonthGrid({
  days,
  anchor,
  today,
  events,
  tz,
  onOpen,
  onDay,
  onCreate,
}: {
  days: string[];
  anchor: string;
  today: string;
  events: CalendarEvent[];
  tz: string;
  onOpen: (e: CalendarEvent) => void;
  onDay: (day: string) => void;
  onCreate: (day: string) => void;
}) {
  const month = anchor.slice(0, 7);
  return (
    <div className="overflow-hidden rounded-lg border" role="region" aria-label="Month">
      <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-[11px] font-medium text-muted-foreground" aria-hidden>
        {days.slice(0, 7).map((d) => (
          <div key={d} className="py-1.5">
            <span className="sm:hidden">{formatCivil(d, { weekday: "narrow" })}</span>
            <span className="hidden sm:inline">{formatCivil(d, { weekday: "short" })}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-[repeat(7,minmax(0,1fr))]">
        {days.map((day) => {
          const dayEvents = events
            .filter((e) => occursOn(e, day, tz))
            .sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start));
          const shown = dayEvents.slice(0, 3);
          const more = dayEvents.length - shown.length;
          const inMonth = day.slice(0, 7) === month;
          return (
            <div
              key={day}
              role="group"
              aria-label={formatCivil(day, { weekday: "long", month: "long", day: "numeric" })}
              className={cn(
                "group flex min-h-20 min-w-0 flex-col gap-0.5 border-r border-b p-1 last:border-r-0 sm:min-h-24 [&:nth-child(7n)]:border-r-0",
                !inMonth && "bg-muted/30 text-muted-foreground",
              )}
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => onDay(day)}
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full text-xs tabular-nums hover:bg-muted",
                    day === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary/90",
                  )}
                  aria-label={`Open ${formatCivil(day, { weekday: "long", month: "long", day: "numeric" })}`}
                >
                  {Number(day.slice(8))}
                </button>
                <button
                  type="button"
                  onClick={() => onCreate(day)}
                  className="hidden size-5 items-center justify-center rounded text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-muted focus-visible:opacity-100 sm:flex"
                  aria-label={`New event on ${formatCivil(day, { month: "long", day: "numeric" })}`}
                >
                  <Plus className="size-3" />
                </button>
              </div>
              {shown.map((e) => (
                <EventChip key={`${e.id}-${day}`} event={e} tz={tz} onOpen={() => onOpen(e)} compact />
              ))}
              {more > 0 && (
                <button type="button" onClick={() => onDay(day)} className="truncate text-left text-[10px] text-muted-foreground hover:underline">
                  +{more} more
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimeGrid({
  days,
  today,
  events,
  tz,
  onOpen,
  onCreate,
}: {
  days: string[];
  today: string;
  events: CalendarEvent[];
  tz: string;
  onOpen: (e: CalendarEvent) => void;
  onCreate: (day: string, hour: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 8 * HOUR_PX - 8;
  }, []);
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const cols = `3.25rem repeat(${days.length}, minmax(0, 1fr))`;
  const minWidth = days.length > 1 ? "min-w-[44rem]" : "";
  const allDay = days.map((d) => events.filter((e) => e.all_day && occursOn(e, d, tz)));
  const hasAllDay = allDay.some((l) => l.length > 0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const nowParts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(now)
    .split(":")
    .map(Number);
  const nowMinutes = nowParts[0] * 60 + nowParts[1];

  return (
    <div className="overflow-x-auto rounded-lg border">
      <div className={minWidth}>
        <div className="grid border-b bg-muted/40" style={{ gridTemplateColumns: cols }}>
          <div />
          {days.map((d) => (
            <div key={d} className="border-l px-1 py-1.5 text-center">
              <div className="text-[11px] text-muted-foreground">{formatCivil(d, { weekday: "short" })}</div>
              <div className={cn("mx-auto flex size-7 items-center justify-center rounded-full text-sm tabular-nums", d === today && "bg-primary font-semibold text-primary-foreground")}>
                {Number(d.slice(8))}
              </div>
            </div>
          ))}
        </div>
        {hasAllDay && (
          <div className="grid border-b" style={{ gridTemplateColumns: cols }}>
            <div className="px-1 py-1 text-right text-[10px] text-muted-foreground">All day</div>
            {allDay.map((list, i) => (
              <div key={days[i]} className="space-y-0.5 border-l p-0.5">
                {list.map((e) => (
                  <EventChip key={e.id} event={e} tz={tz} onOpen={() => onOpen(e)} compact />
                ))}
              </div>
            ))}
          </div>
        )}
        <div ref={scroller} className="max-h-[32rem] overflow-y-auto" role="region" aria-label="Timed events" tabIndex={0}>
          <div className="relative grid" style={{ gridTemplateColumns: cols, height: 24 * HOUR_PX }}>
            <div className="relative">
              {hours.map((h) => (
                <div key={h} className="absolute right-1 -translate-y-1/2 text-[10px] text-muted-foreground tabular-nums" style={{ top: h * HOUR_PX }}>
                  {h === 0 ? "" : `${String(h).padStart(2, "0")}:00`}
                </div>
              ))}
            </div>
            {days.map((day) => (
              <div key={day} className="relative border-l" data-day={day}>
                {hours.map((h) => (
                  <button
                    key={h}
                    type="button"
                    tabIndex={-1}
                    aria-label={`New event ${formatCivil(day, { month: "short", day: "numeric" })} at ${String(h).padStart(2, "0")}:00`}
                    onClick={() => onCreate(day, h)}
                    className="absolute inset-x-0 border-t border-border/60 hover:bg-muted/40"
                    style={{ top: h * HOUR_PX, height: HOUR_PX }}
                  />
                ))}
                {day === today && (
                  <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-danger" style={{ top: (nowMinutes / 60) * HOUR_PX }} />
                )}
                {layoutDay(events, day, tz).map((p) => {
                  const conflict = p.event.conflicts_with.length > 0;
                  return (
                    <button
                      key={p.event.id}
                      type="button"
                      onClick={() => onOpen(p.event)}
                      aria-label={eventLabel(p.event, tz)}
                      data-source={p.event.source}
                      data-conflict={conflict || undefined}
                      className={cn(
                        "absolute z-[5] overflow-hidden rounded border px-1 py-0.5 text-left text-[11px] leading-tight",
                        SOURCE_STYLE[p.event.source].block,
                        conflict && "ring-1 ring-warning",
                      )}
                      style={{
                        top: (p.top / 60) * HOUR_PX,
                        height: Math.max((p.height / 60) * HOUR_PX - 2, 18),
                        left: `calc(${(p.lane / p.lanes) * 100}% + 2px)`,
                        width: `calc(${100 / p.lanes}% - 4px)`,
                      }}
                    >
                      <span className="flex items-center gap-1 font-medium">
                        {conflict && <AlertTriangle className="size-3 shrink-0 text-warning" aria-hidden />}
                        <span className="truncate">{p.event.title || "(No title)"}</span>
                      </span>
                      <span className="block truncate text-muted-foreground tabular-nums">
                        {formatTime(p.event.start, tz)} – {formatTime(p.event.end, tz)}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
