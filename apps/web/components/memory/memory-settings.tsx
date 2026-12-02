"use client";

import { Brain, Download, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Pill } from "@/components/common/status";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { SettingsCard } from "@/components/settings/settings-card";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { memoryApi } from "@/lib/api/endpoints";
import { errorMessage, hasCode } from "@/lib/api/errors";
import type { Memory, MemoryKind, MemorySuggestion } from "@/lib/api/types";
import {
  useCreateMemory,
  useDeleteAllMemories,
  useDeleteMemory,
  useMemories,
  useMemorySettings,
  useSuggestMemories,
  useUpdateMemory,
} from "@/lib/productivity-queries";
import { useConversations } from "@/lib/queries";

export const MEMORY_KINDS: { value: MemoryKind; label: string; hint: string }[] = [
  { value: "preference", label: "Preferences", hint: "How you like things done, e.g. “Reply in British English”." },
  { value: "profile", label: "About me", hint: "Your role, team or background." },
  { value: "project", label: "Projects", hint: "What you're working on." },
  { value: "responsibility", label: "Responsibilities", hint: "Recurring duties, e.g. “I run the Monday stand-up”." },
  { value: "note", label: "Notes", hint: "Anything else worth remembering." },
];

const KIND_LABEL = new Map(MEMORY_KINDS.map((k) => [k.value, k.label]));
const MAX_CHARS = 1000;
const SENSITIVE_MESSAGE = "Memories can't contain passwords, keys or other secrets.";

function memoryError(error: unknown) {
  return hasCode(error, "sensitive_content") ? SENSITIVE_MESSAGE : errorMessage(error);
}

export function MemorySettings() {
  const { workspace, workspaceId } = useWorkspaceContext();
  const memories = useMemories(workspaceId);
  const settings = useMemorySettings(workspaceId);
  const removeAll = useDeleteAllMemories(workspaceId);
  const [confirmAll, setConfirmAll] = useState(false);
  const [exporting, setExporting] = useState(false);
  const switchId = useId();
  const enabled = memories.data?.enabled ?? true;
  const items = memories.data?.items ?? [];

  const exportMemories = async () => {
    setExporting(true);
    try {
      await memoryApi.export(workspaceId);
      toast.success("Your memories are downloading");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <SettingsCard
        title="AI memory"
        description={
          <>
            Facts you want the assistant to remember about you. Enabled memories are shared with the AI assistant and
            agents in <strong>{workspace.name}</strong> only — never with other workspaces or other members. Never store
            passwords, keys or other secrets here.
          </>
        }
        footer={
          <>
            <Button variant="outline" size="sm" onClick={exportMemories} disabled={exporting || items.length === 0}>
              {exporting ? <Spinner /> : <Download />} Export
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="text-danger"
              onClick={() => setConfirmAll(true)}
              disabled={items.length === 0}
            >
              <Trash2 /> Delete all
            </Button>
          </>
        }
      >
        <div className="flex items-start justify-between gap-4 rounded-md border bg-muted/30 p-3">
          <div className="space-y-0.5">
            <Label htmlFor={switchId}>Use memory in this workspace</Label>
            <p className="text-xs text-muted-foreground">
              {enabled
                ? "The assistant and agents see your enabled memories."
                : "Memory is off. Nothing is deleted; the assistant just won't use it."}
            </p>
          </div>
          <Switch
            id={switchId}
            checked={enabled}
            disabled={memories.isPending || settings.isPending}
            onCheckedChange={(value) =>
              settings.mutate(value, {
                onSuccess: (res) => toast.success(res.enabled ? "AI memory turned on" : "AI memory turned off"),
                onError: (error) => toast.error(errorMessage(error)),
              })
            }
          />
        </div>
      </SettingsCard>

      <AddMemoryCard />
      <SuggestMemoriesCard />

      <section aria-labelledby="memory-list-heading" className="space-y-3">
        <h2 id="memory-list-heading" className="font-medium">
          Your memories {items.length > 0 && <span className="text-muted-foreground">({items.length})</span>}
        </h2>
        {memories.isPending ? (
          <TableSkeleton rows={3} columns={2} />
        ) : memories.isError ? (
          <ErrorState error={memories.error} onRetry={() => memories.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={Brain}
            title="Nothing remembered yet"
            description="Add a fact above, or let the AI suggest some from one of your assistant conversations."
          />
        ) : (
          MEMORY_KINDS.filter((k) => items.some((m) => m.kind === k.value)).map((kind) => (
            <div key={kind.value} className="space-y-1.5">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{kind.label}</h3>
              <ul className="divide-y rounded-lg border" aria-label={kind.label}>
                {items
                  .filter((m) => m.kind === kind.value)
                  .map((memory) => (
                    <MemoryRow key={memory.id} memory={memory} />
                  ))}
              </ul>
            </div>
          ))
        )}
      </section>

      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title="Delete all memories?"
        description={`This permanently deletes all ${items.length} of your memories in this workspace. This can't be undone.`}
        confirmLabel="Delete all"
        destructive
        pending={removeAll.isPending}
        onConfirm={() =>
          removeAll.mutate(undefined, {
            onSuccess: () => {
              setConfirmAll(false);
              toast.success("All memories deleted");
            },
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </div>
  );
}

function KindSelect({
  value,
  onChange,
  id,
  label = "Kind",
}: {
  value: MemoryKind;
  onChange: (v: MemoryKind) => void;
  id?: string;
  label?: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as MemoryKind)}>
      <SelectTrigger id={id} aria-label={label} className="w-full sm:w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {MEMORY_KINDS.map((k) => (
          <SelectItem key={k.value} value={k.value}>
            {k.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function AddMemoryCard() {
  const { workspaceId } = useWorkspaceContext();
  const create = useCreateMemory(workspaceId);
  const [kind, setKind] = useState<MemoryKind>("preference");
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const contentId = useId();
  const kindId = useId();
  const hint = MEMORY_KINDS.find((k) => k.value === kind)?.hint;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const text = content.trim();
    if (!text) {
      setError("Write what the assistant should remember.");
      return;
    }
    setError(null);
    create.mutate(
      { kind, content: text, source: "manual" },
      {
        onSuccess: () => {
          setContent("");
          toast.success("Memory added");
        },
        onError: (e) => setError(memoryError(e)),
      },
    );
  };

  return (
    <SettingsCard title="Add a memory">
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field>
          <FieldLabel htmlFor={kindId}>Kind</FieldLabel>
          <KindSelect id={kindId} value={kind} onChange={setKind} />
        </Field>
        <Field data-invalid={Boolean(error) || undefined}>
          <FieldLabel htmlFor={contentId}>What should the assistant remember?</FieldLabel>
          <Textarea
            id={contentId}
            value={content}
            maxLength={MAX_CHARS}
            rows={2}
            aria-invalid={Boolean(error) || undefined}
            onChange={(e) => {
              setContent(e.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. I prefer short, bullet-point answers."
          />
          <FieldDescription>
            {hint} {content.length}/{MAX_CHARS}
          </FieldDescription>
          {error && <FieldError>{error}</FieldError>}
        </Field>
        <div className="flex justify-end">
          <Button type="submit" size="sm" disabled={create.isPending}>
            {create.isPending ? <Spinner /> : <Plus />} Add memory
          </Button>
        </div>
      </form>
    </SettingsCard>
  );
}

function MemoryRow({ memory }: { memory: Memory }) {
  const { workspaceId } = useWorkspaceContext();
  const update = useUpdateMemory(workspaceId);
  const remove = useDeleteMemory(workspaceId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(memory.content);
  const [draftKind, setDraftKind] = useState<MemoryKind>(memory.kind);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const editId = useId();
  const short = memory.content.length > 60 ? `${memory.content.slice(0, 57)}…` : memory.content;

  const save = () => {
    const text = draft.trim();
    if (!text) {
      setError("A memory can't be empty.");
      return;
    }
    update.mutate(
      { id: memory.id, content: text, kind: draftKind },
      {
        onSuccess: () => {
          setEditing(false);
          setError(null);
          toast.success("Memory updated");
        },
        onError: (e) => setError(memoryError(e)),
      },
    );
  };

  return (
    <li className="px-3 py-2.5">
      {editing ? (
        <div className="space-y-2">
          <Field data-invalid={Boolean(error) || undefined}>
            <FieldLabel htmlFor={editId} className="sr-only">
              Edit memory
            </FieldLabel>
            <Textarea
              id={editId}
              value={draft}
              maxLength={MAX_CHARS}
              rows={2}
              aria-invalid={Boolean(error) || undefined}
              onChange={(e) => setDraft(e.target.value)}
              autoFocus
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <KindSelect value={draftKind} onChange={setDraftKind} label="Memory kind" />
            <div className="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setEditing(false);
                  setDraft(memory.content);
                  setDraftKind(memory.kind);
                  setError(null);
                }}
              >
                Cancel
              </Button>
              <Button size="sm" onClick={save} disabled={update.isPending}>
                {update.isPending && <Spinner />} Save
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <p className={memory.enabled ? "text-sm break-words" : "text-sm break-words text-muted-foreground line-through"}>
              {memory.content}
            </p>
            <div className="flex flex-wrap gap-1">
              {memory.source === "suggested" && (
                <Pill tone="brand" icon={Sparkles}>
                  Suggested
                </Pill>
              )}
              {memory.agent_id && <Pill tone="info">One agent only</Pill>}
              {!memory.enabled && <Pill>Disabled</Pill>}
            </div>
          </div>
          <Switch
            size="sm"
            className="mt-1"
            checked={memory.enabled}
            aria-label={`Use memory: ${short}`}
            disabled={update.isPending}
            onCheckedChange={(enabled) =>
              update.mutate({ id: memory.id, enabled }, { onError: (e) => toast.error(errorMessage(e)) })
            }
          />
          <Button variant="ghost" size="icon-xs" aria-label={`Edit memory: ${short}`} onClick={() => setEditing(true)}>
            <Pencil />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label={`Delete memory: ${short}`} onClick={() => setConfirm(true)}>
            <Trash2 />
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete this memory?"
        description={<span className="break-words">“{short}” will be forgotten permanently.</span>}
        confirmLabel="Delete"
        destructive
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(memory.id, {
            onSuccess: () => {
              setConfirm(false);
              toast.success("Memory deleted");
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      />
    </li>
  );
}

function SuggestMemoriesCard() {
  const { workspaceId } = useWorkspaceContext();
  const conversations = useConversations(workspaceId);
  const suggest = useSuggestMemories(workspaceId);
  const create = useCreateMemory(workspaceId);
  const [conversationId, setConversationId] = useState("");
  const [suggestions, setSuggestions] = useState<MemorySuggestion[] | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState(false);
  const selectId = useId();
  const list = conversations.data ?? [];

  const run = () => {
    if (!conversationId) return;
    setSuggestions(null);
    suggest.mutate(conversationId, {
      onSuccess: (res) => {
        setSuggestions(res.suggestions);
        setChosen(new Set(res.suggestions.map((_, i) => i)));
      },
    });
  };

  const addChosen = async () => {
    if (!suggestions) return;
    setAdding(true);
    let added = 0;
    const failed: string[] = [];
    for (const index of [...chosen].sort((a, b) => a - b)) {
      const s = suggestions[index];
      try {
        await create.mutateAsync({ kind: s.kind, content: s.content, source: "suggested" });
        added += 1;
      } catch (error) {
        failed.push(memoryError(error));
      }
    }
    setAdding(false);
    if (added) toast.success(added === 1 ? "1 memory added" : `${added} memories added`);
    if (failed.length) toast.error(failed[0]);
    else {
      setSuggestions(null);
      setChosen(new Set());
    }
  };

  return (
    <SettingsCard
      title="Suggest from a conversation"
      description="The AI reads one of your assistant conversations and proposes up to five durable facts. Nothing is saved until you add them. Uses 1 AI credit."
    >
      <div className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor={selectId}>Conversation</Label>
            <Select value={conversationId} onValueChange={setConversationId} disabled={list.length === 0}>
              <SelectTrigger id={selectId} className="w-full" aria-label="Conversation">
                <SelectValue
                  placeholder={
                    conversations.isPending
                      ? "Loading conversations…"
                      : list.length === 0
                        ? "No assistant conversations yet"
                        : "Choose a conversation"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {list.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.title || "Untitled conversation"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button variant="outline" onClick={run} disabled={!conversationId || suggest.isPending}>
            {suggest.isPending ? <Spinner /> : <Sparkles />} Suggest memories
          </Button>
        </div>
        {suggest.isError && (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(suggest.error)}</AlertDescription>
          </Alert>
        )}
        {suggestions && suggestions.length === 0 && (
          <p className="text-sm text-muted-foreground">No durable facts found in that conversation.</p>
        )}
        {suggestions && suggestions.length > 0 && (
          <div className="space-y-2">
            <ul className="divide-y rounded-md border" aria-label="Suggested memories">
              {suggestions.map((s, i) => {
                const id = `${selectId}-s-${i}`;
                return (
                  <li key={i} className="flex items-start gap-3 px-3 py-2">
                    <Checkbox
                      id={id}
                      className="mt-0.5"
                      checked={chosen.has(i)}
                      onCheckedChange={(v) =>
                        setChosen((prev) => {
                          const next = new Set(prev);
                          if (v === true) next.add(i);
                          else next.delete(i);
                          return next;
                        })
                      }
                    />
                    <Label htmlFor={id} className="block min-w-0 flex-1 font-normal">
                      <span className="block text-sm break-words">{s.content}</span>
                      <span className="block text-xs text-muted-foreground">{KIND_LABEL.get(s.kind) ?? s.kind}</span>
                    </Label>
                  </li>
                );
              })}
            </ul>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setSuggestions(null)}>
                Discard
              </Button>
              <Button size="sm" onClick={addChosen} disabled={chosen.size === 0 || adding}>
                {adding ? <Spinner /> : <Plus />} Add {chosen.size} selected
              </Button>
            </div>
          </div>
        )}
      </div>
    </SettingsCard>
  );
}
