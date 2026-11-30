"use client";

import { AlertTriangle, ArrowRight, Bot, CalendarClock, FileSearch, Inbox, MessageCircle, Pencil, Plus, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PageHeader, Section } from "@/components/common/page-header";
import { RelativeTime } from "@/components/common/relative-time";
import { CardGridSkeleton, ErrorState } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import type { Agent, AgentInput } from "@/lib/api/types";
import { useAgents, useDeleteAgent } from "@/lib/queries";
import { AgentEditor, APPROVAL_MODES, appOfKey, EMPTY_AGENT } from "./agent-editor";

/** Starting points. Tool keys are portable (`app:<app>/<action>`), so they match anyone's own connection. */
const TEMPLATES: { icon: typeof Inbox; title: string; blurb: string; agent: AgentInput }[] = [
  {
    icon: Inbox,
    title: "Inbox triage",
    blurb: "Sorts recent unread email into needs-a-reply, FYI and ignore.",
    agent: {
      ...EMPTY_AGENT,
      name: "Inbox triage",
      description: "Sorts my recent unread email so I know what needs a reply.",
      instructions:
        "Look through my unread email from the last 3 days. Group the messages into: Needs a reply, FYI, Can ignore. For each 'Needs a reply', give the sender and one line on what they want. Never send or draft anything.",
      tools: ["app:gmail/search_emails", "app:gmail/read_email"],
      approval_mode: "read_only",
      max_steps: 8,
    },
  },
  {
    icon: FileSearch,
    title: "GitHub digest",
    blurb: "Summarises notifications, open pull requests and new issues.",
    agent: {
      ...EMPTY_AGENT,
      name: "GitHub digest",
      description: "What happened in my repositories and what needs my attention.",
      instructions:
        "Check my GitHub notifications and recently updated repositories. Summarise open pull requests waiting for me and new issues, most urgent first, with links. Keep it short.",
      tools: ["app:github/list_notifications", "app:github/list_repositories", "app:github/list_pull_requests", "app:github/list_issues"],
      approval_mode: "read_only",
      max_steps: 8,
    },
  },
  {
    icon: CalendarClock,
    title: "Meeting prep",
    blurb: "Briefs you on your next meetings using related email and docs.",
    agent: {
      ...EMPTY_AGENT,
      name: "Meeting prep",
      description: "A short brief for each of my upcoming meetings.",
      instructions:
        "List my meetings for the next 24 hours. For each, look for related recent emails and documents by title or attendee, and write a 3-bullet brief: purpose, open questions, what to bring.",
      tools: ["app:google_calendar/list_events", "app:gmail/search_emails", "app:google_drive/search_files", "app:google_drive/read_file_text"],
      approval_mode: "read_only",
      max_steps: 10,
    },
  },
  {
    icon: MessageCircle,
    title: "Telegram responder",
    blurb: "Drafts replies to messages your bot received; sends only after you approve.",
    agent: {
      ...EMPTY_AGENT,
      name: "Telegram responder",
      description: "Replies to people who messaged my Telegram bot, with my approval.",
      instructions:
        "Read the recent messages sent to my bot. For each one that asks something, propose a short, friendly reply and send it with send_message. Every send waits for my approval.",
      tools: ["app:telegram/get_recent_messages", "app:telegram/list_chats", "app:telegram/send_message"],
      approval_mode: "policy",
      max_steps: 6,
    },
  },
];

export function AgentsPage() {
  const { workspaceId, can } = useWorkspaceContext();
  const router = useRouter();
  const agents = useAgents(workspaceId);
  const [editor, setEditor] = useState<{ agent?: Agent; initial?: AgentInput } | null>(null);
  const canCreate = can("agents.create");
  const openNew = (initial?: AgentInput) => setEditor({ initial: initial ?? EMPTY_AGENT });

  return (
    <div className="space-y-8">
      <PageHeader
        title="AI Agents"
        description="Saved assistants with their own instructions, tools and limits. Run one whenever you need it; it works through your own connected accounts and asks before anything risky."
        actions={
          canCreate && (
            <Button onClick={() => openNew()}>
              <Plus /> New agent
            </Button>
          )
        }
      />

      {agents.isPending ? (
        <CardGridSkeleton count={3} />
      ) : agents.isError ? (
        <ErrorState error={agents.error} onRetry={() => agents.refetch()} />
      ) : (
        agents.data.length > 0 && (
          <Section title="Your agents" description="Private agents and the ones shared in this workspace.">
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {agents.data.map((a) => (
                <AgentCard key={a.id} agent={a} workspaceId={workspaceId} onEdit={() => setEditor({ agent: a })} />
              ))}
            </ul>
          </Section>
        )
      )}

      {canCreate && (
        <Section title="Start from a template" description="Pick one and adjust it. Tools for apps you haven't connected are kept until you connect them.">
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {TEMPLATES.map((t) => (
              <li key={t.title}>
                <button
                  type="button"
                  onClick={() => openNew(t.agent)}
                  className="flex h-full w-full flex-col rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
                >
                  <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <t.icon className="size-4.5" aria-hidden />
                  </span>
                  <span className="mt-3 font-medium">{t.title}</span>
                  <span className="mt-1 text-sm text-muted-foreground">{t.blurb}</span>
                  <span className="mt-auto flex flex-wrap gap-1 pt-3">
                    {[...new Set(t.agent.tools.map(appOfKey))].map((app) => (
                      <Pill key={app}>{app}</Pill>
                    ))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <AgentEditor
        open={editor !== null}
        onOpenChange={(open) => !open && setEditor(null)}
        agent={editor?.agent ?? null}
        initial={editor?.initial ?? null}
        onSaved={(saved) => {
          if (!editor?.agent) router.push(`/w/${workspaceId}/agents/${saved.id}`);
        }}
      />
    </div>
  );
}

function AgentCard({ agent, workspaceId, onEdit }: { agent: Agent; workspaceId: string; onEdit: () => void }) {
  const remove = useDeleteAgent(workspaceId);
  const [confirming, setConfirming] = useState(false);
  const mode = APPROVAL_MODES.find((m) => m.value === agent.approval_mode)!;
  return (
    <li className="flex flex-col rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/20 to-chart-2/20 text-primary">
          <Bot className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">{agent.name}</h3>
          <p className="text-xs text-muted-foreground">
            {agent.is_mine ? "Created by you" : `By ${agent.created_by?.full_name ?? "a former member"}`}
            {agent.last_run_at && (
              <>
                {" · "}last run <RelativeTime value={agent.last_run_at} />
              </>
            )}
          </p>
        </div>
      </div>
      {agent.description && <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">{agent.description}</p>}
      <div className="mt-3 flex flex-wrap gap-1">
        <Pill tone={agent.approval_mode === "always" ? "warning" : "neutral"} icon={mode.icon}>
          {mode.label}
        </Pill>
        <Pill>
          {agent.tools.length} tool{agent.tools.length === 1 ? "" : "s"}
        </Pill>
        <Pill>≤ {agent.max_steps} steps</Pill>
        {agent.visibility === "workspace" && (
          <Pill tone="success" icon={Users}>
            Shared
          </Pill>
        )}
      </div>
      {agent.missing_tools.length > 0 && (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-warning">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          Connect {[...new Set(agent.missing_tools.map(appOfKey))].join(", ")} to use all of its tools.
        </p>
      )}
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <Button size="sm" asChild>
          <Link href={`/w/${workspaceId}/agents/${agent.id}`}>
            Run <ArrowRight />
          </Link>
        </Button>
        {agent.can_edit && (
          <>
            <Button size="sm" variant="ghost" onClick={onEdit}>
              <Pencil /> Edit
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} aria-label={`Delete ${agent.name}`}>
              <Trash2 />
            </Button>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Delete ${agent.name}?`}
        description="The agent and its run conversations are deleted. Actions it already ran stay in Execution History."
        confirmLabel="Delete"
        destructive
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(agent.id, {
            onSuccess: () => {
              toast.success("Agent deleted");
              setConfirming(false);
            },
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </li>
  );
}
