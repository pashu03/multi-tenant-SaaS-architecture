/*
 * Small time-zone helpers built on Intl (no date library). A "civil date" is a calendar day in the
 * person's time zone, written YYYY-MM-DD; instants are ISO strings / Date objects.
 */

export interface ZonedParts {
  year: number;
  month: number; // 1–12
  day: number;
  hour: number;
  minute: number;
  /** 0 = Monday … 6 = Sunday (matches the API's weekdays). */
  weekday: number;
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string) {
  let fmt = partsFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    partsFormatters.set(timeZone, fmt);
  }
  return fmt;
}

const WEEKDAYS: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** A valid IANA zone, falling back to the browser's (then UTC). */
export function safeTimeZone(timeZone: string | null | undefined): string {
  const candidates = [timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone, "UTC"];
  for (const tz of candidates) {
    if (!tz) continue;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    } catch {
      // try the next one
    }
  }
  return "UTC";
}

export function zonedParts(date: Date | string, timeZone: string): ZonedParts {
  const d = typeof date === "string" ? new Date(date) : date;
  const out: Record<string, string> = {};
  for (const p of partsFormatter(timeZone).formatToParts(d)) out[p.type] = p.value;
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour) % 24,
    minute: Number(out.minute),
    weekday: WEEKDAYS[out.weekday] ?? 0,
  };
}

/** Offset of the zone from UTC at that instant, in milliseconds. */
function offsetMs(instant: number, timeZone: string): number {
  const p = zonedParts(new Date(instant), timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return asUtc - Math.floor(instant / 60_000) * 60_000;
}

/** The instant at which the wall clock in `timeZone` reads that civil date & time. */
export function zonedToInstant(civil: string, time: string, timeZone: string): Date {
  const [y, m, d] = civil.split("-").map(Number);
  const [hh, mm] = (time || "00:00").split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh || 0, mm || 0);
  let instant = guess - offsetMs(guess, timeZone);
  const second = guess - offsetMs(instant, timeZone);
  if (second !== instant) instant = second;
  return new Date(instant);
}

const pad = (n: number) => String(n).padStart(2, "0");

export function civilOf(date: Date | string, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function timeOf(date: Date | string, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

export function todayCivil(timeZone: string): string {
  return civilOf(new Date(), timeZone);
}

export function addDays(civil: string, days: number): string {
  const [y, m, d] = civil.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function addMonths(civil: string, months: number): string {
  const [y, m] = civil.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-01`;
}

/** 0 = Monday … 6 = Sunday for a civil date. */
export function weekdayOf(civil: string): number {
  const [y, m, d] = civil.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function startOfWeek(civil: string): string {
  return addDays(civil, -weekdayOf(civil));
}

export function startOfMonth(civil: string): string {
  return `${civil.slice(0, 7)}-01`;
}

export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

/** Formats a civil date (treated as UTC noon so it never shifts a day). */
export function formatCivil(civil: string, options: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = civil.split("-").map(Number);
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}

export function formatInZone(date: Date | string, timeZone: string, options: Intl.DateTimeFormatOptions): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone }).format(d);
}

export function formatTime(date: Date | string, timeZone: string): string {
  return formatInZone(date, timeZone, { hour: "numeric", minute: "2-digit" });
}
