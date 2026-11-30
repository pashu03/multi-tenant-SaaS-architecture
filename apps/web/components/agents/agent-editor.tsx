"use client";

import { AlertTriangle, Eye, ShieldCheck, ShieldQuestion } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import type { Agent, AgentApprovalMode, AgentInput, AgentToolOption } from "@/lib/api/types";
import { useAgentToolOptions, useSaveAgent } from "@/lib/queries";
import { cn } from "@/lib/utils";

export const APPROVAL_MODES: { value: AgentApprovalMode; label: string; help: string; icon: typeof ShieldCheck }[] = [
  { value: "policy", label: "Follow each tool's policy", help: "Lookups run directly; sending or changing things asks you first.", icon: ShieldCheck },
  { value: "always", label: "Ask me before every action", help: "Every tool call waits for your approval, even lookups.", icon: ShieldQuestion },
  { value: "read_only", label: "Read-only", help: "The agent can only look things up. It can never send, post or change anything.", icon: Eye },
];

export const EMPTY_AGENT: AgentInput = {
  name: "",
  description: "",
  instructions: "",
  tools: [],
  approval_mode: "policy",
  max_steps: 6,
  visibility: "private",
};

const APP_NAMES: Record<string, string> = {
  github: "GitHub",
  gmail: "Gmail",
  linkedin: "LinkedIn",
  google_calendar: "Google Calendar",
  google_drive: "Google Drive",
  google_sheets: "Google Sheets",
  telegram: "Telegram",
};

/** Turns `app:gmail/search_emails` into "Gmail" (used when a tool isn't available to show a hint). */
export function appOfKey(key: string) {
  const app = key.split(":")[1]?.split("/")[0] ?? key;
  return APP_NAMES[app] ?? app.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Create or edit an agent. `initial` is either an existing agent or a template's values. */
export function AgentEditor({
  open,
  onOpenChange,
  agent,
  initial,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent?: Agent | null;
  initial?: AgentInput | null;
  onSaved?: (agent: Agent) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        {open && (
          <EditorBody
            key={agent?.id ?? initial?.name ?? "new"}
            agent={agent ?? null}
            initial={agent ?? initial ?? EMPTY_AGENT}
            onDone={(saved) => {
              onOpenChange(false);
              onSaved?.(saved);
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function EditorBody({ agent, initial, onDone }: { agent: Agent | null; initial: AgentInput; onDone: (a: Agent) => void }) {
  const { workspaceId, workspace } = useWorkspaceContext();
  const options = useAgentToolOptions(workspaceId);
  const save = useSaveAgent(workspaceId);
  const [form, setForm] = useState<AgentInput>({
    name: initial.name,
    description: initial.description,
    instructions: initial.instructions,
    tools: [...initial.tools],
    approval_mode: initial.approval_mode,
    max_steps: initial.max_steps,
    visibility: initial.visibility,
  });
  const set = <K extends keyof AgentInput>(key: K, value: AgentInput[K]) => setForm((f) => ({ ...f, [key]: value }));

  const available = useMemo(() => new Map((options.data ?? []).map((o) => [o.key, o])), [options.data]);
  const missing = form.tools.filter((k) => options.isSuccess && !available.has(k));
  const byApp = useMemo(() => {
    const groups = new Map<string, AgentToolOption[]>();
    for (const o of options.data ?? []) groups.set(o.app, [...(groups.get(o.app) ?? []), o]);
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [options.data]);
  const toggle = (key: string, on: boolean) =>
    set("tools", on ? [...new Set([...form.tools, key])] : form.tools.filter((k) => k !== key));

  return (
    <form
      className="flex min-h-full flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (!form.name.trim()) return;
        save.mutate(
          { agentId: agent?.id, body: { ...form, name: form.name.trim() } },
          {
            onSuccess: (saved) => {
              toast.success(agent ? "Agent saved" : `${saved.name} created`);
              onDone(saved);
            },
            onError: (error) => toast.error(errorMessage(error)),
          },
        );
      }}
    >
      <SheetHeader className="border-b">
        <SheetTitle>{agent ? `Edit ${agent.name}` : "New agent"}</SheetTitle>
        <SheetDescription>
          An agent is a saved assistant with its own instructions, a fixed set of tools and limits. Whoever runs it uses
          their own connected accounts.
        </SheetDescription>
      </SheetHeader>

      <div className="flex-1 space-y-6 p-4">
        <Field>
          <FieldLabel htmlFor="agent-name">Name</FieldLabel>
          <Input id="agent-name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Inbox triage" maxLength={80} required />
        </Field>
        <Field>
          <FieldLabel htmlFor="agent-description">What it does</FieldLabel>
          <Input id="agent-description" value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="One line people will see on the agent card" maxLength={500} />
        </Field>
        <Field>
          <FieldLabel htmlFor="agent-instructions">Instructions</FieldLabel>
          <Textarea
            id="agent-instructions"
            value={form.instructions}
            onChange={(e) => set("instructions", e.target.value)}
            rows={6}
            maxLength={8000}
            placeholder="How should the agent work? What should it look at, what should the result look like, what must it never do?"
          />
          <FieldDescription>Safety rules always come first: instructions can&apos;t switch off approvals or permissions.</FieldDescription>
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Tools</legend>
          <p className="text-xs text-muted-foreground">
            Pick from your connected apps and the workspace&apos;s MCP tools. Each person who runs the agent uses their own
            account for these apps.
          </p>
          {options.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : byApp.length === 0 ? (
            <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
              You have no tools yet.{" "}
              <Link href={`/w/${workspaceId}/applications`} className="font-medium text-primary hover:underline">
                Connect an app
              </Link>{" "}
              first, or create the agent now and add tools later.
            </p>
          ) : (
            <div className="space-y-3">
              {byApp.map(([app, items]) => (
                <div key={app} className="rounded-lg border">
                  <p className="border-b bg-muted/40 px-3 py-1.5 text-xs font-medium">{app}</p>
                  <ul className="divide-y">
                    {items.map((o) => {
                      const id = `tool-${o.key}`;
                      const disabledByMode = form.approval_mode === "read_only" && !o.read_only;
                      return (
                        <li key={o.key} className={cn("flex items-start gap-3 px-3 py-2", disabledByMode && "opacity-50")}>
                          <Checkbox
                            id={id}
                            checked={form.tools.includes(o.key)}
                            onCheckedChange={(v) => toggle(o.key, v === true)}
                            className="mt-0.5"
                          />
                          <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                            <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                              {o.title}
                              {o.read_only ? <Pill tone="neutral">Read-only</Pill> : <Pill tone="warning">Writes</Pill>}
                              {disabledByMode && <span className="text-xs font-normal text-muted-foreground">(not used in read-only mode)</span>}
                            </span>
                            {o.description && <span className="line-clamp-2 block text-xs text-muted-foreground">{o.description}</span>}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
          {missing.length > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-2 text-xs">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
              <span>
                {missing.length} selected tool{missing.length === 1 ? " needs an app" : "s need apps"} you haven&apos;t connected
                ({[...new Set(missing.map(appOfKey))].join(", ")}). They&apos;re kept and work once connected.{" "}
                <Link href={`/w/${workspaceId}/applications`} className="font-medium text-primary hover:underline">
                  Connect apps
                </Link>
              </span>
            </div>
          )}
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Approvals</legend>
          <RadioGroup value={form.approval_mode} onValueChange={(v) => set("approval_mode", v as AgentApprovalMode)} className="gap-2">
            {APPROVAL_MODES.map((m) => (
              <label key={m.value} htmlFor={`mode-${m.value}`} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5">
                <RadioGroupItem id={`mode-${m.value}`} value={m.value} className="mt-0.5" />
                <span>
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    <m.icon className="size-3.5 text-primary" aria-hidden /> {m.label}
                  </span>
                  <span className="block text-xs text-muted-foreground">{m.help}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="agent-steps">Step limit</FieldLabel>
            <Input
              id="agent-steps"
              type="number"
              min={1}
              max={20}
              value={form.max_steps}
              onChange={(e) => set("max_steps", Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
            />
            <FieldDescription>Each step is one AI request, which also caps what a run can cost.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel>Who can use it</FieldLabel>
            <RadioGroup value={form.visibility} onValueChange={(v) => set("visibility", v as AgentInput["visibility"])} className="gap-1.5 pt-1">
              <label htmlFor="vis-private" className="flex items-center gap-2 text-sm">
                <RadioGroupItem id="vis-private" value="private" /> Only me
              </label>
              <label htmlFor="vis-workspace" className={cn("flex items-center gap-2 text-sm", workspace.type === "personal" && "opacity-50")}>
                <RadioGroupItem id="vis-workspace" value="workspace" disabled={workspace.type === "personal"} /> Everyone in this workspace
              </label>
            </RadioGroup>
            {workspace.type === "personal" && <FieldDescription>Sharing is available in team workspaces.</FieldDescription>}
          </Field>
        </div>
        {save.isError && <FieldError>{errorMessage(save.error)}</FieldError>}
      </div>

      <SheetFooter className="border-t">
        <Button type="submit" disabled={!form.name.trim() || save.isPending}>
          {save.isPending && <Spinner />} {agent ? "Save changes" : "Create agent"}
        </Button>
      </SheetFooter>
    </form>
  );
}
