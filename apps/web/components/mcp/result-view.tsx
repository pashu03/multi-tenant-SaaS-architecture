"use client";

/**
 * Human-friendly views of tool and app-action results.
 *
 * Results are untrusted data from external services. Everything here renders through React (escaped
 * text, never HTML), links are only followed when they are plain https URLs, and remote images are
 * never loaded. Shapes are recognised from the data itself, so the same views work for an action run
 * from the Run tab, the AI Assistant, Execution History or an agent.
 */

import {
  Bell,
  BookMarked,
  CalendarDays,
  ChevronDown,
  CircleCheck,
  CircleDot,
  ExternalLink,
  Eye,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  GitPullRequest,
  GitPullRequestDraft,
  Inbox,
  Lock,
  type LucideIcon,
  Mail,
  MapPin,
  MailOpen,
  MessageCircle,
  MessageSquare,
  Paperclip,
  Presentation,
  Send,
  Star,
  Table2,
  UserRound,
  Users,
  Video,
} from "lucide-react";
import { createContext, type ReactNode, useContext, useState } from "react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { CopyButton } from "@/components/common/copy-button";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { errorMessage } from "@/lib/api/errors";
import type { Execution } from "@/lib/api/types";
import { useConnectionTools, useExecuteConnectionTool } from "@/lib/queries";
import { humanize, initials, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : typeof v === "number" ? String(v) : null;
const list = (v: unknown): Obj[] | null => (Array.isArray(v) && v.every(isObj) ? (v as Obj[]) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The result as data: structured content, or a single JSON text block. `undefined` = plain text/binary. */
export function resultData(execution: Execution): unknown {
  const result = execution.result;
  if (!result) return undefined;
  if (result.structured_content != null) return result.structured_content;
  if (result.content.length === 1 && result.content[0].type === "text" && typeof result.content[0].text === "string") {
    const text = result.content[0].text.trim();
    if (text.startsWith("{") || text.startsWith("[")) {
      try {
        return JSON.parse(text);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

// ----------------------------------------------------------------------------- recognition

export type ResultKind =
  | "emails"
  | "email"
  | "events"
  | "event"
  | "calendars"
  | "repositories"
  | "issues"
  | "issue"
  | "pull_requests"
  | "github_notifications"
  | "files"
  | "file"
  | "sheet_values"
  | "spreadsheet"
  | "chat_messages"
  | "chats"
  | "profile"
  | "receipt"
  | "table"
  | "record";

export interface ResultInfo {
  kind: ResultKind;
  headline: string;
  icon: LucideIcon;
  /** A few lines previewing the content (subjects, titles, names). */
  preview: string[];
  /** A recognised app shape with a dedicated view (vs. a generic table / key-value view). */
  rich: boolean;
}

function counted(n: number, one: string, many = `${one}s`): string {
  if (n === 0) return `No ${many}`;
  return `${n} ${n === 1 ? one : many}`;
}

function titles(items: Obj[], ...keys: string[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    const value = keys.map((k) => str(item[k])).find(Boolean);
    if (value) out.push(value.trim());
    if (out.length === 3) break;
  }
  return out;
}

export function describeResult(data: unknown): ResultInfo {
  const make = (kind: ResultKind, headline: string, icon: LucideIcon, preview: string[] = [], rich = true): ResultInfo => ({
    kind,
    headline,
    icon,
    preview,
    rich,
  });
  if (isObj(data)) {
    const messages = list(data.messages);
    if (messages && messages.some((m) => "chat" in m))
      return make("chat_messages", counted(messages.length, "message"), MessageCircle, titles(messages, "text"));
    if (messages && ("result_size_estimate" in data || messages.length === 0 || messages.some((m) => "subject" in m)))
      return make("emails", counted(messages.length, "email"), Mail, titles(messages, "subject", "snippet"));
    const events = list(data.events);
    if (events) return make("events", counted(events.length, "event"), CalendarDays, titles(events, "summary"));
    const calendars = list(data.calendars);
    if (calendars) return make("calendars", counted(calendars.length, "calendar"), CalendarDays, titles(calendars, "summary"));
    const repos = list(data.repositories);
    if (repos) return make("repositories", counted(repos.length, "repository", "repositories"), BookMarked, titles(repos, "full_name"));
    const issues = list(data.issues);
    if (issues) return make("issues", counted(issues.length, "issue"), CircleDot, titles(issues, "title"));
    const pulls = list(data.pull_requests);
    if (pulls) return make("pull_requests", counted(pulls.length, "pull request"), GitPullRequest, titles(pulls, "title"));
    const notes = list(data.notifications);
    if (notes) return make("github_notifications", counted(notes.length, "notification"), Bell, titles(notes, "title"));
    const files = list(data.files);
    if (files) return make("files", counted(files.length, "file"), Folder, titles(files, "name"));
    const chats = list(data.chats);
    if (chats) return make("chats", counted(chats.length, "chat"), MessageSquare, titles(chats, "name", "username"));
    if (Array.isArray(data.values) && "range" in data)
      return make("sheet_values", counted(data.values.length, "row"), Table2, [str(data.range) ?? ""].filter(Boolean));
    if (list(data.sheets) && "spreadsheet_id" in data)
      return make("spreadsheet", str(data.title) ?? "Spreadsheet", FileSpreadsheet);
    if ("body" in data && "subject" in data && "from" in data)
      return make("email", str(data.subject) ?? "(no subject)", Mail);
    if ("summary" in data && "start" in data && "end" in data)
      return make("event", str(data.summary) ?? "Event", CalendarDays);
    if ("number" in data && "title" in data && "state" in data)
      return make("issue", `#${str(data.number)} ${str(data.title) ?? ""}`.trim(), data.is_pull_request ? GitPullRequest : CircleDot);
    if ("name" in data && "mime_type" in data) return make("file", str(data.name) ?? "File", fileIcon(str(data.mime_type)));
    const receipt = receiptHeadline(data);
    if (receipt) return make("receipt", receipt, CircleCheck);
    if ("name" in data && ("email" in data || "username" in data) && Object.keys(data).length <= 6)
      return make("profile", str(data.name) ?? str(data.username) ?? "Profile", UserRound);
    return make("record", "Result", FileText, [], false);
  }
  const rows = list(data);
  if (rows) return make("table", counted(rows.length, "row"), Table2, [], false);
  return make("record", "Result", FileText, [], false);
}

function receiptHeadline(d: Obj): string | null {
  if (d.sent === true) return "chat" in d ? "Message sent" : "Email sent";
  if ("draft_id" in d) return "Draft saved";
  if (d.published === true) return "Post published";
  if (d.deleted === true) return "Deleted";
  if ("updated_rows" in d) return `${num(d.updated_rows) ?? "Rows"} row${d.updated_rows === 1 ? "" : "s"} added`;
  if ("updated_cells" in d) return `${num(d.updated_cells) ?? "Cells"} cell${d.updated_cells === 1 ? "" : "s"} updated`;
  if ("spreadsheet_id" in d && "url" in d) return "Spreadsheet created";
  if ("id" in d && "url" in d && "created_at" in d && Object.keys(d).length === 3) return "Comment posted";
  return null;
}

// ----------------------------------------------------------------------------- small pieces

function safeHref(value: unknown): string | null {
  const s = str(value);
  if (!s) return null;
  try {
    const url = new URL(s);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function OpenLink({ href, children }: { href: unknown; children: ReactNode }) {
  const safe = safeHref(href);
  if (!safe) return null;
  return (
    <a
      href={safe}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
    >
      {children}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

/** A title that links out when the item has a safe URL. */
function TitleLink({ href, children, className }: { href: unknown; children: ReactNode; className?: string }) {
  const safe = safeHref(href);
  const cls = cn("min-w-0 truncate text-sm font-medium", className);
  if (!safe) return <span className={cls}>{children}</span>;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer nofollow" className={cn(cls, "hover:text-primary hover:underline")}>
      {children}
    </a>
  );
}

function toDate(value: unknown): Date | null {
  if (typeof value === "number") return new Date(value < 1e12 ? value * 1000 : value);
  const s = str(value);
  if (!s) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const date = dateOnly ? new Date(+dateOnly[1], +dateOnly[2] - 1, +dateOnly[3]) : new Date(s);
  return Number.isNaN(date.getTime()) ? null : date;
}

function shortDate(value: unknown): string {
  const date = toDate(value);
  if (!date) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString())
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

function fullDate(value: unknown): string {
  const date = toDate(value);
  return date
    ? date.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })
    : (str(value) ?? "");
}

function ago(value: unknown): string {
  const date = toDate(value);
  return date ? relativeTime(date.toISOString()) : "";
}

function parseAddress(value: unknown): { name: string; email: string | null } {
  const s = str(value) ?? "";
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(s);
  if (match) return { name: match[1].trim() || match[2], email: match[2] };
  return { name: s || "Unknown", email: s.includes("@") ? s : null };
}

const MONOGRAM_TONES = [
  "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  "bg-teal-500/15 text-teal-700 dark:text-teal-300",
];

function Monogram({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-semibold",
        size === "lg" ? "size-11 text-sm" : "size-8 text-[11px]",
        MONOGRAM_TONES[hash % MONOGRAM_TONES.length],
      )}
    >
      {initials(name.replace(/[^\p{L}\p{N}\s]/gu, " "), "?")}
    </span>
  );
}

function Empty({ icon: Icon, title, hint }: { icon: LucideIcon; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted">
        <Icon className="size-5 text-muted-foreground" aria-hidden />
      </span>
      <p className="text-sm font-medium">{title}</p>
      {hint && <p className="max-w-sm text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2 text-xs">
      <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
    </div>
  );
}

function Meta({ icon: Icon, children }: { icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      {Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
      <span className="truncate">{children}</span>
    </span>
  );
}

function Rows({ children, label }: { children: ReactNode; label: string }) {
  return (
    <ul aria-label={label} className="divide-y overflow-hidden rounded-lg border bg-card">
      {children}
    </ul>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return <span className="rounded-full border bg-muted/50 px-2 py-0.5 text-[11px] leading-4">{children}</span>;
}

function ReadableText({ text }: { text: string }) {
  return (
    <div className="max-h-[50dvh] overflow-y-auto rounded-lg border bg-background p-4 text-sm leading-relaxed break-words whitespace-pre-wrap">
      {text}
    </div>
  );
}

// ----------------------------------------------------------------------------- drill-down

/** The execution whose result is on screen; lets a view run a related read-only action on the same app. */
export const ResultContext = createContext<Execution | null>(null);

/**
 * A button that runs a related action of the same connected app (e.g. "Read email" for a search result)
 * and shows its result in place, so nobody has to copy ids between actions.
 */
function RelatedDetail({
  toolName,
  args,
  label,
  icon: Icon,
  fallback = null,
  children,
}: {
  toolName: string;
  args: Record<string, unknown> | null;
  label: string;
  icon: LucideIcon;
  fallback?: ReactNode;
  children: (data: Obj) => ReactNode;
}) {
  const execution = useContext(ResultContext);
  const { workspaceId } = useWorkspaceContext();
  const connectionId = execution?.connection_id ?? "";
  const tools = useConnectionTools(workspaceId, connectionId, Boolean(connectionId));
  const run = useExecuteConnectionTool(workspaceId, connectionId);
  const [state, setState] = useState<{ data?: Obj; error?: string } | null>(null);
  const tool = tools.data?.find((t) => t.name === toolName && t.enabled && t.policy !== "deny");
  if (!connectionId || !args || (tools.isSuccess && !tool)) return <>{fallback}</>;
  if (state?.data) return <div className="pt-1">{children(state.data)}</div>;
  return (
    <div className="space-y-1.5">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!tool || run.isPending}
        onClick={() =>
          tool &&
          run.mutate(
            { toolId: tool.id, args },
            {
              onSuccess: (done) => {
                const data = resultData(done);
                if (done.status === "succeeded" && isObj(data)) setState({ data });
                else if (done.status === "pending_approval")
                  setState({ error: "This action is set to “Ask me first”. Approve it in Execution History to see it." });
                else setState({ error: done.error?.message ?? "Couldn't open it." });
              },
              onError: (error) => setState({ error: errorMessage(error) }),
            },
          )
        }
      >
        {run.isPending ? <Spinner /> : <Icon />} {label}
      </Button>
      {state?.error && (
        <p role="alert" className="text-xs text-danger">
          {state.error}
        </p>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------- Gmail

function EmailList({ messages }: { messages: Obj[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (messages.length === 0)
    return <Empty icon={Inbox} title="No emails matched" hint="Try a broader search, for example in:inbox newer_than:30d." />;
  return (
    <Rows label="Emails">
      {messages.map((m, index) => {
        const id = str(m.id) ?? String(index);
        const from = parseAddress(m.from);
        const unread = m.unread === true;
        const expanded = open === id;
        return (
          <li key={id}>
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setOpen(expanded ? null : id)}
              className="flex w-full items-start gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/50"
            >
              <Monogram name={from.name} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className={cn("truncate text-sm", unread ? "font-semibold" : "font-medium text-foreground/80")}>
                    {from.name}
                  </span>
                  {unread && <span className="size-2 shrink-0 rounded-full bg-primary" title="Unread" />}
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{shortDate(m.date)}</span>
                </span>
                <span className={cn("block truncate text-sm", unread ? "font-medium" : "text-foreground/80")}>
                  {str(m.subject) ?? "(no subject)"}
                </span>
                <span className={cn("block text-xs text-muted-foreground", expanded ? "break-words whitespace-pre-wrap" : "truncate")}>
                  {str(m.snippet)?.trim()}
                </span>
              </span>
              <ChevronDown
                className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-180")}
                aria-hidden
              />
            </button>
            {expanded && (
              <dl className="space-y-1.5 border-t bg-muted/30 px-3 py-3 sm:pl-14">
                <Fact label="From">{from.email && from.email !== from.name ? `${from.name} <${from.email}>` : from.name}</Fact>
                {str(m.to) && <Fact label="To">{str(m.to)}</Fact>}
                <Fact label="Date">{fullDate(m.date)}</Fact>
                <Fact label="Message id">
                  <span className="inline-flex items-center gap-1">
                    <code className="font-mono">{id}</code>
                    <CopyButton value={id} label="Copy message id" />
                  </span>
                </Fact>
                <div className="pt-1.5">
                  <RelatedDetail
                    toolName="read_email"
                    args={str(m.id) ? { message_id: id } : null}
                    label="Open full email"
                    icon={MailOpen}
                    fallback={<p className="text-xs text-muted-foreground">Turn on “Read email” to open messages here.</p>}
                  >
                    {(email) => (
                      <div className="rounded-lg border bg-background p-4">
                        <EmailReader email={email} />
                      </div>
                    )}
                  </RelatedDetail>
                </div>
              </dl>
            )}
          </li>
        );
      })}
    </Rows>
  );
}

function EmailReader({ email }: { email: Obj }) {
  const from = parseAddress(email.from);
  const attachments = Array.isArray(email.attachments) ? email.attachments.filter((a): a is string => typeof a === "string") : [];
  const body = str(email.body);
  return (
    <article className="space-y-4">
      <h3 className="text-lg leading-snug font-semibold break-words">{str(email.subject) ?? "(no subject)"}</h3>
      <div className="flex items-start gap-3">
        <Monogram name={from.name} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">{from.name}</span>
            {from.email && from.email !== from.name && <span className="text-xs text-muted-foreground">{from.email}</span>}
            <span className="ml-auto text-xs text-muted-foreground">{fullDate(email.date)}</span>
          </div>
          {str(email.to) && <p className="truncate text-xs text-muted-foreground">to {str(email.to)}</p>}
          {str(email.cc) && <p className="truncate text-xs text-muted-foreground">cc {str(email.cc)}</p>}
        </div>
      </div>
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {attachments.map((name, i) => (
            <span key={i} className="inline-flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-1 text-xs">
              <Paperclip className="size-3" aria-hidden /> {name}
            </span>
          ))}
        </div>
      )}
      {body ? <ReadableText text={body} /> : <p className="text-sm text-muted-foreground">This email has no text body.</p>}
      {email.body_truncated === true && <p className="text-xs text-muted-foreground">Long email: only the beginning is shown.</p>}
    </article>
  );
}

// ----------------------------------------------------------------------------- Calendar

function eventWhen(e: Obj): { start: Date | null; end: Date | null; allDay: boolean } {
  const allDay = typeof e.start === "string" && e.start.length === 10;
  return { start: toDate(e.start), end: toDate(e.end), allDay };
}

function dayLabel(date: Date): string {
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const base = date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
  if (date.toDateString() === today.toDateString()) return `Today · ${base}`;
  if (date.toDateString() === tomorrow.toDateString()) return `Tomorrow · ${base}`;
  return base;
}

const clock = (d: Date | null) => (d ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "");

function EventItem({ event }: { event: Obj }) {
  const { start, end, allDay } = eventWhen(event);
  const cancelled = event.status === "cancelled";
  const attendees = Array.isArray(event.attendees) ? event.attendees.length : 0;
  return (
    <li className="flex gap-3 px-3 py-2.5">
      <div className="w-20 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums sm:w-24">
        {allDay ? "All day" : (
          <>
            <span className="block font-medium text-foreground">{clock(start)}</span>
            {end && <span className="block">{clock(end)}</span>}
          </>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1 border-l-2 border-primary/50 pl-3">
        <TitleLink href={event.url} className={cn("block whitespace-normal", cancelled && "text-muted-foreground line-through")}>
          {str(event.summary) ?? "(no title)"}
        </TitleLink>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {str(event.location) && <Meta icon={MapPin}>{str(event.location)}</Meta>}
          {attendees > 0 && <Meta icon={Users}>{counted(attendees, "guest")}</Meta>}
          {cancelled && <Pill tone="danger">Cancelled</Pill>}
        </div>
        {(safeHref(event.meet_link) || safeHref(event.url)) && (
          <div className="flex flex-wrap gap-3 pt-0.5">
            {safeHref(event.meet_link) && (
              <a
                href={safeHref(event.meet_link) ?? undefined}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                <Video className="size-3.5" aria-hidden /> Join Google Meet
              </a>
            )}
            <OpenLink href={event.url}>Open in Google Calendar</OpenLink>
          </div>
        )}
      </div>
    </li>
  );
}

function EventAgenda({ events }: { events: Obj[] }) {
  if (events.length === 0)
    return <Empty icon={CalendarDays} title="No events in this period" hint="Your calendar is free, or try a wider time range." />;
  const groups: { key: string; label: string; items: Obj[] }[] = [];
  for (const event of events) {
    const { start } = eventWhen(event);
    const key = start ? start.toDateString() : "unknown";
    let group = groups.find((g) => g.key === key);
    if (!group) {
      group = { key, label: start ? dayLabel(start) : "No date", items: [] };
      groups.push(group);
    }
    group.items.push(event);
  }
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.key} aria-label={group.label}>
          <h4 className="mb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{group.label}</h4>
          <Rows label={`Events on ${group.label}`}>
            {group.items.map((event, i) => (
              <EventItem key={str(event.id) ?? i} event={event} />
            ))}
          </Rows>
        </section>
      ))}
    </div>
  );
}

function CalendarList({ calendars }: { calendars: Obj[] }) {
  if (calendars.length === 0) return <Empty icon={CalendarDays} title="No calendars" />;
  return (
    <Rows label="Calendars">
      {calendars.map((c, i) => (
        <li key={str(c.id) ?? i} className="flex items-center gap-3 px-3 py-2.5">
          <span className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary">
            <CalendarDays className="size-4" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{str(c.summary) ?? str(c.id)}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[str(c.time_zone), str(c.access_role) && humanize(String(c.access_role))].filter(Boolean).join(" · ")}
            </p>
          </div>
          {c.primary === true && <Pill tone="brand">Primary</Pill>}
        </li>
      ))}
    </Rows>
  );
}

// ----------------------------------------------------------------------------- GitHub

function RepoList({ repos }: { repos: Obj[] }) {
  if (repos.length === 0) return <Empty icon={BookMarked} title="No repositories" />;
  return (
    <Rows label="Repositories">
      {repos.map((r, i) => (
        <li key={str(r.full_name) ?? i} className="space-y-1 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <BookMarked className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <TitleLink href={r.url}>{str(r.full_name)}</TitleLink>
            <Pill tone={r.private ? "warning" : "neutral"} icon={r.private ? Lock : undefined}>
              {r.private ? "Private" : "Public"}
            </Pill>
          </div>
          {str(r.description) && <p className="line-clamp-2 text-xs text-muted-foreground">{str(r.description)}</p>}
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {str(r.language) && <Meta>{str(r.language)}</Meta>}
            {num(r.stars) !== null && <Meta icon={Star}>{num(r.stars)}</Meta>}
            {num(r.open_issues) !== null && <Meta icon={CircleDot}>{num(r.open_issues)} open</Meta>}
            {str(r.updated_at) && <Meta>Updated {ago(r.updated_at)}</Meta>}
          </div>
        </li>
      ))}
    </Rows>
  );
}

function stateIcon(item: Obj, pull: boolean) {
  const open = item.state === "open";
  if (pull && item.draft === true) return <GitPullRequestDraft className="size-4 text-muted-foreground" aria-label="Draft" />;
  if (pull) return <GitPullRequest className={cn("size-4", open ? "text-success" : "text-violet-600 dark:text-violet-400")} aria-label={open ? "Open" : "Closed"} />;
  return open ? (
    <CircleDot className="size-4 text-success" aria-label="Open" />
  ) : (
    <CircleCheck className="size-4 text-violet-600 dark:text-violet-400" aria-label="Closed" />
  );
}

function Labels({ labels }: { labels: unknown }) {
  const names = Array.isArray(labels) ? labels.filter((l): l is string => typeof l === "string") : [];
  if (names.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {names.map((name) => (
        <Chip key={name}>{name}</Chip>
      ))}
    </span>
  );
}

function IssueList({ items, pull }: { items: Obj[]; pull: boolean }) {
  if (items.length === 0)
    return <Empty icon={pull ? GitPullRequest : CircleDot} title={pull ? "No pull requests" : "No issues"} hint="Nothing matches this state filter." />;
  return (
    <Rows label={pull ? "Pull requests" : "Issues"}>
      {items.map((item, i) => (
        <li key={str(item.number) ?? i} className="flex gap-3 px-3 py-2.5">
          <span className="pt-0.5">{stateIcon(item, pull)}</span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <TitleLink href={item.url} className="whitespace-normal">
                {str(item.title)}
              </TitleLink>
              <Labels labels={item.labels} />
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <Meta>#{str(item.number)}</Meta>
              {str(item.author) && <Meta icon={UserRound}>{str(item.author)}</Meta>}
              {pull && str(item.head) && <Meta>{`${str(item.head)} → ${str(item.base) ?? ""}`}</Meta>}
              {num(item.comments) ? <Meta icon={MessageSquare}>{num(item.comments)}</Meta> : null}
              {str(item.updated_at) && <Meta>Updated {ago(item.updated_at)}</Meta>}
            </div>
            <RelatedDetail toolName="get_issue" args={issueRef(item.url)} label="View details" icon={Eye}>
              {(issue) => (
                <div className="mt-1 rounded-lg border bg-background p-3">
                  <IssueDetail issue={issue} />
                </div>
              )}
            </RelatedDetail>
          </div>
        </li>
      ))}
    </Rows>
  );
}

/** owner/repo and number from a GitHub issue or pull-request URL. */
function issueRef(url: unknown): { repo: string; number: number } | null {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)/.exec(str(url) ?? "");
  return match ? { repo: match[1], number: Number(match[2]) } : null;
}

function IssueDetail({ issue }: { issue: Obj }) {
  const pull = issue.is_pull_request === true;
  const body = str(issue.body);
  return (
    <article className="space-y-3">
      <div className="flex items-start gap-2">
        <span className="pt-1">{stateIcon(issue, pull)}</span>
        <h3 className="text-lg leading-snug font-semibold break-words">
          {str(issue.title)} <span className="font-normal text-muted-foreground">#{str(issue.number)}</span>
        </h3>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Pill tone={issue.state === "open" ? "success" : "neutral"}>{humanize(String(issue.state ?? ""))}</Pill>
        {str(issue.author) && <Meta icon={UserRound}>{str(issue.author)}</Meta>}
        {str(issue.created_at) && <Meta>Opened {ago(issue.created_at)}</Meta>}
        <Labels labels={issue.labels} />
      </div>
      {body ? <ReadableText text={body} /> : "body" in issue ? <p className="text-sm text-muted-foreground">No description.</p> : null}
      <OpenLink href={issue.url}>Open on GitHub</OpenLink>
    </article>
  );
}

function GithubNotifications({ items }: { items: Obj[] }) {
  if (items.length === 0)
    return <Empty icon={Bell} title="You're all caught up" hint="No GitHub notifications. Turn on “include read” to see older ones." />;
  return (
    <Rows label="GitHub notifications">
      {items.map((n, i) => (
        <li key={i} className="flex gap-3 px-3 py-2.5">
          <span className="pt-0.5">
            {n.type === "PullRequest" ? (
              <GitPullRequest className="size-4 text-muted-foreground" aria-hidden />
            ) : (
              <CircleDot className="size-4 text-muted-foreground" aria-hidden />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className={cn("text-sm", n.unread ? "font-semibold" : "text-foreground/80")}>{str(n.title)}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[str(n.repository), str(n.reason) && humanize(String(n.reason)), ago(n.updated_at)].filter(Boolean).join(" · ")}
            </p>
          </div>
          {n.unread === true && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" title="Unread" />}
        </li>
      ))}
    </Rows>
  );
}

// ----------------------------------------------------------------------------- Drive & Sheets

function fileIcon(mime: string | null): LucideIcon {
  const m = mime ?? "";
  if (m.includes("folder")) return Folder;
  if (m.includes("spreadsheet") || m.includes("csv") || m.includes("excel")) return FileSpreadsheet;
  if (m.includes("presentation") || m.includes("powerpoint")) return Presentation;
  if (m.startsWith("image/")) return FileImage;
  if (m.includes("document") || m.startsWith("text/") || m.includes("pdf") || m.includes("word")) return FileText;
  return File;
}

function fileSize(bytes: unknown): string | null {
  const n = num(bytes);
  if (n === null) return null;
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

function FileTypeIcon({ mime }: { mime: string | null }) {
  const props = { className: "size-4 text-muted-foreground", "aria-hidden": true } as const;
  switch (fileIcon(mime)) {
    case Folder:
      return <Folder {...props} />;
    case FileSpreadsheet:
      return <FileSpreadsheet {...props} />;
    case Presentation:
      return <Presentation {...props} />;
    case FileImage:
      return <FileImage {...props} />;
    case FileText:
      return <FileText {...props} />;
    default:
      return <File {...props} />;
  }
}

function FileRow({ file }: { file: Obj }) {
  const owners = Array.isArray(file.owners) ? file.owners.filter((o): o is string => typeof o === "string") : [];
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
        <FileTypeIcon mime={str(file.mime_type)} />
      </span>
      <div className="min-w-0 flex-1">
        <TitleLink href={file.url} className="block">
          {str(file.name)}
        </TitleLink>
        <p className="truncate text-xs text-muted-foreground">
          {[owners[0], str(file.modified_at) && `Modified ${ago(file.modified_at)}`, fileSize(file.size_bytes)].filter(Boolean).join(" · ")}
        </p>
      </div>
    </div>
  );
}

function FileList({ files }: { files: Obj[] }) {
  if (files.length === 0) return <Empty icon={Folder} title="No files found" hint="Try a different search term." />;
  return (
    <Rows label="Files">
      {files.map((file, i) => (
        <li key={str(file.id) ?? i} className="px-3 py-2.5">
          <FileRow file={file} />
        </li>
      ))}
    </Rows>
  );
}

function FileDetail({ file }: { file: Obj }) {
  return (
    <div className="space-y-3">
      <div className="rounded-lg border bg-card px-3 py-2.5">
        <FileRow file={file} />
      </div>
      {str(file.text) && <ReadableText text={String(file.text)} />}
      {file.text_truncated === true && <p className="text-xs text-muted-foreground">Long file: only the beginning is shown.</p>}
    </div>
  );
}

function cellText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value) && value.every((v) => typeof v !== "object")) return value.join(", ");
  const json = JSON.stringify(value);
  return json.length > 120 ? `${json.slice(0, 117)}…` : json;
}

const MAX_ROWS = 200;

function Grid({ header, rows, numbered = false }: { header: string[]; rows: unknown[][]; numbered?: boolean }) {
  return (
    <div className="space-y-1.5">
      <div className="max-h-[55dvh] overflow-auto rounded-lg border">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 bg-muted">
            <tr>
              {numbered && <th className="w-10 border-b px-2 py-1.5 text-right font-medium text-muted-foreground">#</th>}
              {header.map((h, i) => (
                <th key={i} className="border-b px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, MAX_ROWS).map((row, r) => (
              <tr key={r} className="odd:bg-background even:bg-muted/30">
                {numbered && <td className="border-b px-2 py-1.5 text-right text-muted-foreground tabular-nums">{r + 2}</td>}
                {header.map((_, c) => (
                  <td key={c} className="max-w-64 border-b px-2.5 py-1.5 align-top break-words">
                    {cellText(row[c])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > MAX_ROWS && <p className="text-xs text-muted-foreground">Showing the first {MAX_ROWS} of {rows.length} rows.</p>}
    </div>
  );
}

function SheetValues({ data }: { data: Obj }) {
  const values = (Array.isArray(data.values) ? data.values : []).map((r) => (Array.isArray(r) ? r : [r]));
  if (values.length === 0) return <Empty icon={Table2} title="This range is empty" />;
  const width = Math.max(...values.map((r) => r.length));
  const header = Array.from({ length: width }, (_, i) => cellText(values[0][i]) || `Column ${i + 1}`);
  return (
    <div className="space-y-2">
      {str(data.range) && <p className="font-mono text-xs text-muted-foreground">{str(data.range)}</p>}
      <Grid header={header} rows={values.slice(1)} numbered />
    </div>
  );
}

function SpreadsheetInfo({ data }: { data: Obj }) {
  const sheets = list(data.sheets) ?? [];
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5">
        <span className="flex size-8 items-center justify-center rounded-md bg-success/10 text-success">
          <FileSpreadsheet className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <TitleLink href={data.url} className="block">
            {str(data.title) ?? "Spreadsheet"}
          </TitleLink>
          <p className="text-xs text-muted-foreground">{counted(sheets.length, "sheet")}</p>
        </div>
      </div>
      <Rows label="Sheets">
        {sheets.map((sheet, i) => (
          <li key={i} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="truncate">{str(sheet.title)}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {num(sheet.rows) ?? "?"} rows × {num(sheet.columns) ?? "?"} columns
            </span>
          </li>
        ))}
      </Rows>
    </div>
  );
}

// ----------------------------------------------------------------------------- Telegram, profiles, receipts

function chatName(chat: unknown): string {
  if (!isObj(chat)) return "Unknown";
  return str(chat.name) ?? str(chat.username) ?? str(chat.id) ?? "Unknown";
}

function ChatMessages({ messages }: { messages: Obj[] }) {
  if (messages.length === 0)
    return <Empty icon={MessageCircle} title="No recent messages" hint="Telegram keeps bot messages for 24 hours. Send your bot a message and run this again." />;
  return (
    <Rows label="Messages">
      {messages.map((m, i) => {
        const sender = chatName(m.from ?? m.chat);
        const chat = chatName(m.chat);
        return (
          <li key={str(m.message_id) ?? i} className="flex gap-3 px-3 py-2.5">
            <Monogram name={sender} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate text-sm font-medium">{sender}</span>
                {chat !== sender && <span className="truncate text-xs text-muted-foreground">in {chat}</span>}
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{shortDate(m.date)}</span>
              </div>
              <p className="text-sm break-words whitespace-pre-wrap">{str(m.text) ?? "(no text)"}</p>
            </div>
          </li>
        );
      })}
    </Rows>
  );
}

function ChatList({ chats }: { chats: Obj[] }) {
  if (chats.length === 0)
    return <Empty icon={MessageSquare} title="No chats yet" hint="Send your bot a message (or add it to a group), then run this again." />;
  return (
    <Rows label="Chats">
      {chats.map((c, i) => (
        <li key={str(c.id) ?? i} className="flex items-center gap-3 px-3 py-2.5">
          <Monogram name={chatName(c)} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{chatName(c)}</p>
            <p className="truncate text-xs text-muted-foreground">{[str(c.username), str(c.id) && `id ${str(c.id)}`].filter(Boolean).join(" · ")}</p>
          </div>
          {str(c.type) && <Pill>{humanize(String(c.type))}</Pill>}
        </li>
      ))}
    </Rows>
  );
}

function Profile({ data }: { data: Obj }) {
  const name = str(data.name) ?? str(data.username) ?? "Profile";
  const rest = Object.entries(data).filter(([k, v]) => !["name", "picture"].includes(k) && v !== null && v !== "");
  return (
    <div className="flex items-start gap-4 rounded-lg border bg-card p-4">
      <Monogram name={name} size="lg" />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-base font-semibold">{name}</p>
        <dl className="space-y-1">
          {rest.map(([k, v]) => (
            <Fact key={k} label={humanize(k)}>
              {cellText(v)}
            </Fact>
          ))}
        </dl>
      </div>
    </div>
  );
}

const RECEIPT_HIDDEN = new Set(["sent", "published", "deleted", "url"]);

function Receipt({ data, headline }: { data: Obj; headline: string }) {
  const facts = Object.entries(data).filter(([k, v]) => !RECEIPT_HIDDEN.has(k) && v !== null && v !== "");
  return (
    <div className="flex items-start gap-3 rounded-lg border border-success/30 bg-success/5 p-4">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
        {data.sent === true ? <Send className="size-4" aria-hidden /> : <CircleCheck className="size-4" aria-hidden />}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-medium">{headline}</p>
        {facts.length > 0 && (
          <dl className="space-y-1">
            {facts.map(([k, v]) => (
              <Fact key={k} label={humanize(k)}>
                {isObj(v) ? chatName(v) : cellText(v)}
              </Fact>
            ))}
          </dl>
        )}
        <OpenLink href={data.url}>Open</OpenLink>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------- generic

function GenericTable({ rows }: { rows: Obj[] }) {
  if (rows.length === 0) return <Empty icon={Table2} title="No results" />;
  const keys: string[] = [];
  for (const row of rows.slice(0, 50)) for (const k of Object.keys(row)) if (!keys.includes(k) && keys.length < 8) keys.push(k);
  return <Grid header={keys.map(humanize)} rows={rows.map((row) => keys.map((k) => row[k]))} />;
}

function GenericRecord({ data }: { data: unknown }) {
  if (!isObj(data)) return <ReadableText text={cellText(data)} />;
  const entries = Object.entries(data);
  if (entries.length === 0) return <Empty icon={FileText} title="Empty result" />;
  return (
    <dl className="divide-y rounded-lg border bg-card">
      {entries.map(([key, value]) => (
        <div key={key} className="grid gap-1 px-3 py-2 sm:grid-cols-[10rem_1fr] sm:gap-3">
          <dt className="text-xs font-medium text-muted-foreground">{humanize(key)}</dt>
          <dd className="min-w-0 text-sm break-words">
            {list(value) && (value as Obj[]).length > 0 ? (
              <GenericTable rows={value as Obj[]} />
            ) : typeof value === "string" && value.length > 200 ? (
              <span className="whitespace-pre-wrap">{value}</span>
            ) : (
              cellText(value) || <span className="text-muted-foreground">—</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The dedicated view for a recognised result, or a generic table / key-value view. */
export function ResultPreview({ data, info }: { data: unknown; info: ResultInfo }) {
  const d = isObj(data) ? data : {};
  switch (info.kind) {
    case "emails":
      return <EmailList messages={list(d.messages) ?? []} />;
    case "email":
      return <EmailReader email={d} />;
    case "events":
      return <EventAgenda events={list(d.events) ?? []} />;
    case "event":
      return (
        <Rows label="Event">
          <EventItem event={d} />
        </Rows>
      );
    case "calendars":
      return <CalendarList calendars={list(d.calendars) ?? []} />;
    case "repositories":
      return <RepoList repos={list(d.repositories) ?? []} />;
    case "issues":
      return <IssueList items={list(d.issues) ?? []} pull={false} />;
    case "pull_requests":
      return <IssueList items={list(d.pull_requests) ?? []} pull />;
    case "issue":
      return <IssueDetail issue={d} />;
    case "github_notifications":
      return <GithubNotifications items={list(d.notifications) ?? []} />;
    case "files":
      return <FileList files={list(d.files) ?? []} />;
    case "file":
      return <FileDetail file={d} />;
    case "sheet_values":
      return <SheetValues data={d} />;
    case "spreadsheet":
      return <SpreadsheetInfo data={d} />;
    case "chat_messages":
      return <ChatMessages messages={list(d.messages) ?? []} />;
    case "chats":
      return <ChatList chats={list(d.chats) ?? []} />;
    case "profile":
      return <Profile data={d} />;
    case "receipt":
      return <Receipt data={d} headline={info.headline} />;
    case "table":
      return <GenericTable rows={list(data) ?? []} />;
    default:
      return <GenericRecord data={data} />;
  }
}
