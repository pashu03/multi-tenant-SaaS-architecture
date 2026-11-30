"use client";

import { ArrowLeft, Bot, Pencil, Users } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ChatView, ConversationList } from "@/components/assistant/assistant-page";
import { ErrorState } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAgent, useAgentRuns, useAssistantStatus } from "@/lib/queries";
import { AgentEditor, APPROVAL_MODES, appOfKey } from "./agent-editor";

export function AgentDetail() {
  const { workspaceId } = useWorkspaceContext();
  const { agentId } = useParams<{ agentId: string }>();
  const agent = useAgent(workspaceId, agentId);
  const runs = useAgentRuns(workspaceId, agentId);
  const status = useAssistantStatus(workspaceId);
  const [selection, setSelection] = useState<{ id: string | null | undefined; key: number }>({ id: undefined, key: 0 });
  const [mobileList, setMobileList] = useState(false);
  const [editing, setEditing] = useState(false);

  if (agent.isError) return <ErrorState error={agent.error} onRetry={() => agent.refetch()} />;
  if (agent.isPending || status.isPending) return <Skeleton className="h-[70dvh] w-full" />;
  const a = agent.data;
  const mode = APPROVAL_MODES.find((m) => m.value === a.approval_mode)!;
  // Default to a fresh run; pick a past run from the list to review it.
  const activeId = selection.id === undefined ? null : selection.id;
  const pick = (id: string | null) => {
    setSelection((s) => ({ id, key: s.key + 1 }));
    setMobileList(false);
  };

  const list = (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b p-3">
        <p className="text-xs font-medium text-muted-foreground uppercase">Your runs</p>
      </div>
      <div className="min-h-0 flex-1">
        <ConversationList
          items={runs.data ?? []}
          activeId={activeId}
          onSelect={(id) => pick(id)}
          onNew={() => pick(null)}
          newLabel="New run"
        />
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <Button size="icon-sm" variant="ghost" asChild aria-label="All agents">
          <Link href={`/w/${workspaceId}/agents`}>
            <ArrowLeft />
          </Link>
        </Button>
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/20 to-chart-2/20 text-primary">
          <Bot className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold">{a.name}</h1>
          {a.description && <p className="text-sm text-muted-foreground">{a.description}</p>}
          <div className="mt-2 flex flex-wrap gap-1">
            <Pill tone={a.approval_mode === "always" ? "warning" : "neutral"} icon={mode.icon}>
              {mode.label}
            </Pill>
            <Pill>≤ {a.max_steps} steps</Pill>
            {a.visibility === "workspace" && (
              <Pill tone="success" icon={Users}>
                Shared
              </Pill>
            )}
            {a.missing_tools.length > 0 && (
              <Pill tone="warning">Needs {[...new Set(a.missing_tools.map(appOfKey))].join(", ")}</Pill>
            )}
          </div>
        </div>
        {a.can_edit && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil /> Edit
          </Button>
        )}
      </div>

      {status.data && !status.data.enabled ? (
        <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
          The AI provider isn&apos;t configured on this server yet (<code className="font-mono">AI_API_KEY</code>), so agents can&apos;t run.
        </div>
      ) : (
        <div className="flex h-[calc(100dvh-13rem)] min-h-[28rem] overflow-hidden rounded-xl border bg-card">
          <aside className="hidden w-60 shrink-0 flex-col border-r bg-muted/30 md:flex">{list}</aside>
          <Sheet open={mobileList} onOpenChange={setMobileList}>
            <SheetContent side="left" className="w-72 gap-0 p-0">
              <SheetHeader className="sr-only">
                <SheetTitle>Runs</SheetTitle>
              </SheetHeader>
              {list}
            </SheetContent>
          </Sheet>
          {status.data && (
            <ChatView
              key={selection.key}
              conversationId={activeId}
              status={status.data}
              agent={a}
              onCreated={(id) => setSelection((s) => ({ id, key: s.key }))}
              onOpenList={() => setMobileList(true)}
            />
          )}
        </div>
      )}

      <AgentEditor open={editing} onOpenChange={setEditing} agent={a} />
    </div>
  );
}
