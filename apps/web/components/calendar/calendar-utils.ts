import type { CalendarEvent } from "@/lib/api/types";
import { addDays, addMonths, civilOf, daysBetween, startOfMonth, startOfWeek, zonedParts } from "@/lib/tz";

export type CalendarView = "day" | "week" | "month";

export const HOUR_PX = 44;

export interface VisibleRange {
  /** First civil day shown (inclusive). */
  start: string;
  /** Day after the last civil day shown (exclusive). */
  end: string;
  days: string[];
}

export function visibleRange(view: CalendarView, anchor: string): VisibleRange {
  let start: string;
  let count: number;
  if (view === "day") {
    start = anchor;
    count = 1;
  } else if (view === "week") {
    start = startOfWeek(anchor);
    count = 7;
  } else {
    start = startOfWeek(startOfMonth(anchor));
    const monthEnd = addMonths(anchor, 1);
    count = Math.ceil(daysBetween(start, monthEnd) / 7) * 7;
  }
  const days = Array.from({ length: count }, (_, i) => addDays(start, i));
  return { start, end: addDays(start, count), days };
}

export function shiftAnchor(view: CalendarView, anchor: string, direction: -1 | 1): string {
  if (view === "day") return addDays(anchor, direction);
  if (view === "week") return addDays(anchor, 7 * direction);
  return addMonths(anchor, direction);
}

/** Civil days an all-day event covers (end is exclusive, as calendars store it). */
export function allDayDays(event: CalendarEvent): { first: string; last: string } {
  const first = event.start.slice(0, 10);
  let last = event.end.slice(0, 10);
  if (last > first) last = addDays(last, -1);
  else last = first;
  return { first, last };
}

/** Does the event show on this civil day? */
export function occursOn(event: CalendarEvent, day: string, timeZone: string): boolean {
  if (event.all_day) {
    const { first, last } = allDayDays(event);
    return day >= first && day <= last;
  }
  const first = civilOf(event.start, timeZone);
  const endParts = zonedParts(event.end, timeZone);
  // An event ending exactly at midnight doesn't spill into the next day.
  let last = civilOf(event.end, timeZone);
  if (endParts.hour === 0 && endParts.minute === 0 && last > first) last = addDays(last, -1);
  return day >= first && day <= last;
}

export interface PositionedEvent {
  event: CalendarEvent;
  /** Minutes from the start of the day. */
  top: number;
  /** Minutes long (at least 20 for readability). */
  height: number;
  lane: number;
  lanes: number;
}

/** Timed segments for one civil day, laid out in side-by-side lanes when they overlap. */
export function layoutDay(events: CalendarEvent[], day: string, timeZone: string): PositionedEvent[] {
  const segments = events
    .filter((e) => !e.all_day && occursOn(e, day, timeZone))
    .map((event) => {
      const startDay = civilOf(event.start, timeZone);
      const endDay = civilOf(event.end, timeZone);
      const s = zonedParts(event.start, timeZone);
      const en = zonedParts(event.end, timeZone);
      const from = startDay < day ? 0 : s.hour * 60 + s.minute;
      const to = endDay > day ? 24 * 60 : en.hour * 60 + en.minute;
      return { event, from, to: Math.max(to, from + 20) };
    })
    .sort((a, b) => a.from - b.from || b.to - a.to);

  const result: PositionedEvent[] = [];
  let cluster: { item: (typeof segments)[number]; lane: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1));
    for (const c of cluster)
      result.push({ event: c.item.event, top: c.item.from, height: c.item.to - c.item.from, lane: c.lane, lanes });
    cluster = [];
  };
  for (const item of segments) {
    if (item.from >= clusterEnd && cluster.length) flush();
    const used = new Set(cluster.filter((c) => c.item.to > item.from).map((c) => c.lane));
    let lane = 0;
    while (used.has(lane)) lane += 1;
    cluster.push({ item, lane });
    clusterEnd = Math.max(clusterEnd, item.to);
  }
  if (cluster.length) flush();
  return result;
}

export const SOURCE_STYLE: Record<CalendarEvent["source"], { label: string; block: string; dot: string }> = {
  omnidesk: {
    label: "OmniDesk",
    block: "border-brand/40 bg-brand/10 text-foreground hover:bg-brand/15",
    dot: "bg-brand",
  },
  google: {
    label: "Google Calendar",
    block: "border-info/40 bg-info/10 text-foreground hover:bg-info/15",
    dot: "bg-info",
  },
};
