"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Blocks, MessageSquarePlus, PanelLeft, Sparkles, Square, Trash2, Wrench } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { RelativeTime } from "@/components/common/relative-time";
import { ErrorState } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { agentsApi, assistantApi } from "@/lib/api/endpoints";
import { errorMessage } from "@/lib/api/errors";
import type { StreamEvent } from "@/lib/api/client";
import type { Agent, AssistantStatus, AssistantTool, ChatMessage, ChatPart, Conversation, Execution } from "@/lib/api/types";
import {
  qk,
  useAssistantStatus,
  useConversation,
  useConversations,
  useCreateConversation,
  useDeleteConversation,
} from "@/lib/queries";
import { cn } from "@/lib/utils";
import { Markdown } from "./markdown";
import { ApprovalCard, ToolCallCard } from "./tool-call-card";

interface LiveTurn {
  userText: string | null;
  parts: ChatPart[];
  error: { code: string; message: string } | null;
}

const SUGGESTIONS: { suffix: string; prompt: string }[] = [
  { suffix: "__list_repositories", prompt: "Which of my GitHub repositories were updated most recently?" },
  { suffix: "__search_emails", prompt: "Summarize my unread emails from the last 3 days" },
  { suffix: "__list_events", prompt: "What's on my calendar this week?" },
  { suffix: "__search_files", prompt: "Find my most recently edited documents in Drive" },
  { suffix: "__get_recent_messages", prompt: "Show the latest messages people sent to my Telegram bot" },
  { suffix: "__list_notifications", prompt: "Do I have any GitHub notifications that need attention?" },
];

export function AssistantPage() {
  const { workspaceId } = useWorkspaceContext();
  const status = useAssistantStatus(workspaceId);
  const conversations = useConversations(workspaceId);
  // `id` undefined = nothing picked yet (show the most recent); null = a new, unsaved chat.
  // `key` changes only when the person switches chats, so creating a chat mid-stream keeps the view.
  // `?c=<id>` (e.g. from Universal Search) opens that conversation directly.
  const requested = useSearchParams().get("c");
  const [selection, setSelection] = useState<{ id: string | null | undefined; key: number }>({
    id: requested ?? undefined,
    key: 0,
  });
  const [mobileList, setMobileList] = useState(false);
  const activeId = selection.id === undefined ? (conversations.data?.[0]?.id ?? null) : selection.id;
  const pick = (id: string | null) => {
    setSelection((s) => ({ id, key: s.key + 1 }));
    setMobileList(false);
  };

  if (status.isError) return <ErrorState error={status.error} onRetry={() => status.refetch()} />;
  if (status.isPending) return <Skeleton className="h-[70dvh] w-full" />;
  if (!status.data.enabled) return <NotConfigured />;

  const list = (
    <ConversationList
      items={conversations.data ?? []}
      activeId={activeId}
      onSelect={(id) => pick(id)}
      onNew={() => pick(null)}
    />
  );

  return (
    <div className="-my-2 flex h-[calc(100dvh-6.5rem)] min-h-[30rem] overflow-hidden rounded-xl border bg-card">
      <aside className="hidden w-64 shrink-0 flex-col border-r bg-muted/30 md:flex">{list}</aside>
      <Sheet open={mobileList} onOpenChange={setMobileList}>
        <SheetContent side="left" className="w-72 gap-0 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Conversations</SheetTitle>
          </SheetHeader>
          {list}
        </SheetContent>
      </Sheet>
      <ChatView
        key={selection.key}
        conversationId={activeId}
        status={status.data}
        onCreated={(id) => setSelection((s) => ({ id, key: s.key }))}
        onOpenList={() => setMobileList(true)}
      />
    </div>
  );
}

function NotConfigured() {
  return (
    <div className="mx-auto max-w-xl space-y-3 rounded-xl border bg-card p-8 text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Sparkles className="size-6" aria-hidden />
      </span>
      <h1 className="text-xl font-semibold">The AI assistant isn&apos;t switched on yet</h1>
      <p className="text-sm text-muted-foreground">
        A platform administrator needs to add an AI provider key (<code className="font-mono">AI_API_KEY</code>, for
        example a free Google Gemini key) to the server and restart it. After that, everyone in every workspace can use the assistant, within their
        plan&apos;s monthly AI requests.
      </p>
    </div>
  );
}

export function ConversationList({
  items,
  activeId,
  onSelect,
  onNew,
  newLabel = "New chat",
}: {
  items: Conversation[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  newLabel?: string;
}) {
  const { workspaceId } = useWorkspaceContext();
  const remove = useDeleteConversation(workspaceId);
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  return (
    <div className="flex h-full flex-col">
      <div className="border-b p-3">
        <Button className="w-full justify-start" variant="outline" onClick={onNew}>
          <MessageSquarePlus /> {newLabel}
        </Button>
      </div>
      <nav aria-label="Conversations" className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {items.length === 0 && <p className="px-2 py-4 text-center text-xs text-muted-foreground">No conversations yet.</p>}
        {items.map((c) => (
          <div
            key={c.id}
            className={cn(
              "group flex items-center gap-1 rounded-md pr-1 transition-colors hover:bg-muted",
              c.id === activeId && "bg-muted",
            )}
          >
            <button
              type="button"
              onClick={() => onSelect(c.id)}
              aria-current={c.id === activeId ? "page" : undefined}
              className="min-w-0 flex-1 px-2 py-2 text-left"
            >
              <span className="flex items-center gap-1.5">
                {c.status === "awaiting_approval" && <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-label="Waiting for approval" />}
                <span className="truncate text-sm">{c.title}</span>
              </span>
              <span className="block text-[11px] text-muted-foreground">
                <RelativeTime value={c.updated_at} />
              </span>
            </button>
            <Button
              size="icon-sm"
              variant="ghost"
              className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              aria-label={`Delete ${c.title}`}
              onClick={() => setDeleting(c)}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
      </nav>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this conversation?"
        description="The messages are deleted. Actions the assistant already ran stay in Execution History."
        confirmLabel="Delete"
        destructive
        pending={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => setDeleting(null),
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </div>
  );
}

export function ChatView({
  conversationId,
  status,
  onCreated,
  agent = null,
  onOpenList,
}: {
  conversationId: string | null;
  status: AssistantStatus;
  onCreated: (id: string) => void;
  /** When set, a new conversation is a run of this agent (its tools, instructions and limits). */
  agent?: Agent | null;
  onOpenList: () => void;
}) {
  const { workspaceId } = useWorkspaceContext();
  const qc = useQueryClient();
  const create = useCreateConversation(workspaceId);
  const [draft, setDraft] = useState("");
  const [live, setLive] = useState<LiveTurn | null>(null);
  const [streaming, setStreaming] = useState(false);
  // While an answer streams, the live view is the source of truth; history reloads when it ends.
  const detail = useConversation(workspaceId, conversationId, !streaming);
  const [decided, setDecided] = useState<string[]>([]);
  // How many stored messages existed when the live turn started: while streaming, only those are shown,
  // so the reloaded history and the live view never show the same turn twice.
  const [liveBase, setLiveBase] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const allMessages = detail.data?.messages ?? [];
  const messages = liveBase !== null ? allMessages.slice(0, liveBase) : allMessages;
  const awaiting = detail.data?.status === "awaiting_approval";
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const pending = useMemo(
    () =>
      awaiting && !live
        ? (lastAssistant?.parts ?? []).filter((p) => p.execution?.status === "pending_approval" && !decided.includes(p.execution.id))
        : [],
    [awaiting, live, lastAssistant, decided],
  );
  const used = status.credits_used;
  const limit = status.credits_limit;

  const scrollDown = () => requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: "end" }));

  const refresh = async (id: string) => {
    if (agent) {
      qc.invalidateQueries({ queryKey: qk.agentRuns(workspaceId, agent.id) });
      qc.invalidateQueries({ queryKey: qk.agents(workspaceId), exact: true });
    }
    await Promise.all([
      qc.fetchQuery({ queryKey: qk.conversation(workspaceId, id), queryFn: () => assistantApi.get(workspaceId, id), staleTime: 0 }),
      qc.invalidateQueries({ queryKey: qk.conversations(workspaceId) }),
      qc.invalidateQueries({ queryKey: qk.assistantStatus(workspaceId) }),
      qc.invalidateQueries({ queryKey: qk.executionsAll(workspaceId) }),
    ]);
  };

  const onEvent = (e: StreamEvent) => {
    setLive((turn) => {
      const t: LiveTurn = turn ?? { userText: null, parts: [], error: null };
      const parts = [...t.parts];
      const d = e.data as Record<string, string>;
      if (e.event === "text") {
        const last = parts[parts.length - 1];
        if (last?.type === "text") parts[parts.length - 1] = { ...last, text: (last.text ?? "") + d.delta };
        else parts.push({ type: "text", text: d.delta });
      } else if (e.event === "tool_call") {
        parts.push({ type: "tool_call", tool_use_id: d.tool_use_id, name: d.name, title: d.title, source: d.source, arguments: e.data.arguments, status: "running" });
      } else if (e.event === "tool_result") {
        const i = parts.findIndex((p) => p.tool_use_id === d.tool_use_id);
        if (i >= 0) parts[i] = { ...parts[i], status: d.status ?? (d.error ? "blocked" : "succeeded"), error: d.error ?? null };
      } else if (e.event === "error") {
        return { ...t, parts, error: { code: d.code, message: d.message } };
      }
      return { ...t, parts };
    });
    scrollDown();
  };

  // `target` resolves the conversation id once known (an agent run learns it from its first event).
  const run = async (target: () => string | null, start: (signal: AbortSignal) => Promise<void>, userText: string | null) => {
    const controller = new AbortController();
    abort.current = controller;
    setStreaming(true);
    setLiveBase(allMessages.length);
    setLive({ userText, parts: [], error: null });
    scrollDown();
    let failed = false;
    try {
      await start(controller.signal);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        failed = true;
        toast.error(errorMessage(error));
      }
    } finally {
      setStreaming(false);
      abort.current = null;
      const id = target();
      if (id) await refresh(id);
      setDecided([]);
      // The stored history now holds the turn; keep only an error message, if there was one.
      setLive((t) => (t?.error && !failed ? { userText: null, parts: [], error: t.error } : null));
      setLiveBase(null);
      scrollDown();
    }
  };

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || streaming) return;
    let id = conversationId;
    if (!id && agent) {
      // A new agent run: the server creates the conversation and announces it in the first event.
      setDraft("");
      let created: string | null = null;
      await run(
        () => created,
        (signal) =>
          agentsApi.run(
            workspaceId,
            agent.id,
            message,
            (e) => {
              if (e.event === "run") {
                created = String(e.data.conversation_id);
                onCreated(created);
              } else onEvent(e);
            },
            signal,
          ),
        message,
      );
      return;
    }
    if (!id) {
      try {
        id = (await create.mutateAsync()).id;
      } catch (error) {
        toast.error(errorMessage(error));
        return;
      }
      onCreated(id);
    }
    setDraft("");
    const target = id;
    await run(() => target, (signal) => assistantApi.send(workspaceId, target, message, onEvent, signal), message);
  };

  const resume = () => {
    if (!conversationId || streaming) return;
    const target = conversationId;
    void run(() => target, (signal) => assistantApi.resume(workspaceId, target, onEvent, signal), null);
  };

  const onDecided = (executionId: string) => {
    const next = [...decided, executionId];
    setDecided(next);
    const remaining = pending.filter((p) => p.execution && !next.includes(p.execution.id));
    if (remaining.length === 0) resume(); // every pending action is decided: carry on automatically
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(draft);
    }
  };

  const empty = messages.length === 0 && !live;
  const suggestions = suggestionsFor(status.tools);

  return (
    <section aria-label="Chat" className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <Button size="icon-sm" variant="ghost" className="md:hidden" aria-label="Show conversations" onClick={onOpenList}>
          <PanelLeft />
        </Button>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{detail.data?.title ?? "New conversation"}</h1>
        {!agent && <ToolsPopover tools={status.tools} />}
        <span className="hidden text-xs text-muted-foreground sm:inline" title="AI requests used this month">
          {used}
          {limit !== null ? ` / ${limit}` : ""} AI requests
        </span>
      </header>

      <div className="flex-1 overflow-y-auto px-3 py-4 sm:px-6" aria-live="polite">
        {detail.isPending && conversationId && !live ? (
          <div className="mx-auto max-w-3xl space-y-3">
            <Skeleton className="ml-auto h-10 w-1/2" />
            <Skeleton className="h-24 w-3/4" />
          </div>
        ) : empty ? (
          agent ? (
            <AgentEmpty agent={agent} />
          ) : (
            <EmptyChat suggestions={suggestions} hasTools={status.tools.length > 0} onPick={(p) => void send(p)} />
          )
        ) : (
          <div className="mx-auto max-w-3xl space-y-5">
            {messages.map((m) => (
              <MessageView key={m.id} message={m} />
            ))}
            {pending.length > 0 && (
              <div className="space-y-2">
                {pending.map((p) => (
                  <ApprovalCard key={p.execution!.id} execution={p.execution as Execution} part={p} onDecided={onDecided} />
                ))}
                <p className="text-xs text-muted-foreground">
                  Waiting on someone else?{" "}
                  <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={resume}>
                    Check again
                  </button>
                </p>
              </div>
            )}
            {live && <LiveTurnView turn={live} streaming={streaming} />}
          </div>
        )}
        <div ref={bottom} />
      </div>

      <form
        className="border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border bg-background p-2 focus-within:ring-2 focus-within:ring-ring/40">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={
              awaiting
                ? "Approve or reject the pending action first…"
                : agent && !conversationId
                  ? `Describe the task for ${agent.name}…`
                  : "Ask anything, or tell the assistant what to do…"
            }
            aria-label="Message the assistant"
            disabled={awaiting && !streaming}
            rows={1}
            className="max-h-40 min-h-9 flex-1 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
          />
          {streaming ? (
            <Button type="button" size="icon" variant="outline" aria-label="Stop" onClick={() => abort.current?.abort()}>
              <Square />
            </Button>
          ) : (
            <Button type="submit" size="icon" aria-label="Send" disabled={!draft.trim() || awaiting}>
              {create.isPending ? <Spinner /> : <ArrowUp />}
            </Button>
          )}
        </div>
        <p className="mx-auto mt-1.5 max-w-3xl text-center text-[11px] text-muted-foreground">
          The assistant only uses your own connected apps and the tools you&apos;re allowed to run. Anything that sends or
          changes data asks for approval first.
        </p>
      </form>
    </section>
  );
}

function suggestionsFor(tools: AssistantTool[]) {
  const picked = SUGGESTIONS.filter((s) => tools.some((t) => t.name.endsWith(s.suffix))).map((s) => s.prompt);
  return [...picked, "What can you help me with in this workspace?"].slice(0, 4);
}

function AgentEmpty({ agent }: { agent: Agent }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-3 py-12 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/20 to-chart-2/20 text-primary">
        <Sparkles className="size-6" aria-hidden />
      </span>
      <h2 className="text-xl font-semibold">Give {agent.name} a task</h2>
      {agent.description && <p className="text-sm text-muted-foreground">{agent.description}</p>}
      <p className="text-xs text-muted-foreground">
        It can take up to {agent.max_steps} step{agent.max_steps === 1 ? "" : "s"} and only uses the tools it was given,
        through your own connected accounts.
      </p>
    </div>
  );
}

function EmptyChat({ suggestions, hasTools, onPick }: { suggestions: string[]; hasTools: boolean; onPick: (p: string) => void }) {
  const { workspaceId } = useWorkspaceContext();
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-5 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/20 to-chart-2/20 text-primary">
        <Sparkles className="size-6" aria-hidden />
      </span>
      <div>
        <h2 className="text-xl font-semibold">How can I help?</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          I can look things up and take actions across your connected apps, asking you before anything is sent or changed.
        </p>
      </div>
      <div className="grid w-full gap-2 sm:grid-cols-2">
        {suggestions.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onPick(s)}
            className="rounded-lg border bg-background p-3 text-left text-sm transition-colors hover:border-primary/40 hover:bg-muted/50"
          >
            {s}
          </button>
        ))}
      </div>
      {!hasTools && (
        <p className="text-xs text-muted-foreground">
          No apps connected yet, so I can only chat.{" "}
          <Link href={`/w/${workspaceId}/applications`} className="font-medium text-primary hover:underline">
            Connect your apps
          </Link>{" "}
          to let me work with GitHub, Gmail, Calendar and more.
        </p>
      )}
    </div>
  );
}

function MessageView({ message }: { message: ChatMessage }) {
  if (message.role === "user") {
    const text = message.parts.map((p) => p.text ?? "").join("\n");
    return <UserBubble text={text} />;
  }
  return (
    <div className="space-y-2">
      {message.parts.map((part, i) =>
        part.type === "text" ? <Markdown key={i} text={part.text ?? ""} /> : <ToolCallCard key={part.tool_use_id ?? i} part={part} />,
      )}
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm whitespace-pre-wrap text-primary-foreground">
        {text}
      </p>
    </div>
  );
}

function LiveTurnView({ turn, streaming }: { turn: LiveTurn; streaming: boolean }) {
  return (
    <div className="space-y-5">
      {turn.userText && <UserBubble text={turn.userText} />}
      <div className="space-y-2">
        {turn.parts.map((part, i) =>
          part.type === "text" ? <Markdown key={i} text={part.text ?? ""} /> : <ToolCallCard key={part.tool_use_id ?? i} part={part} />,
        )}
        {streaming && turn.parts.length === 0 && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Thinking…
          </p>
        )}
        {turn.error && (
          <div role="alert" className="rounded-md border border-danger/30 bg-danger/5 p-3 text-sm">
            {turn.error.message}
          </div>
        )}
      </div>
    </div>
  );
}

function ToolsPopover({ tools }: { tools: AssistantTool[] }) {
  const { workspaceId } = useWorkspaceContext();
  const bySource = tools.reduce<Record<string, AssistantTool[]>>((acc, t) => {
    (acc[t.source] ??= []).push(t);
    return acc;
  }, {});
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost">
          <Wrench /> {tools.length} tools
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <p className="text-sm font-medium">What the assistant can use</p>
        <p className="mt-0.5 text-xs text-muted-foreground">Your connected apps and the workspace&apos;s enabled MCP tools.</p>
        <div className="mt-3 max-h-72 space-y-3 overflow-y-auto">
          {tools.length === 0 && <p className="text-xs text-muted-foreground">Nothing yet. Connect an app to give the assistant tools.</p>}
          {Object.entries(bySource).map(([source, items]) => (
            <div key={source}>
              <p className="text-xs font-medium text-muted-foreground">{source}</p>
              <ul className="mt-1 space-y-1">
                {items.map((t) => (
                  <li key={t.name} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">{t.title}</span>
                    {t.needs_approval && <Pill tone="warning">Asks first</Pill>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <Button size="sm" variant="outline" className="mt-3 w-full" asChild>
          <Link href={`/w/${workspaceId}/applications`}>
            <Blocks /> Manage apps
          </Link>
        </Button>
      </PopoverContent>
    </Popover>
  );
}
