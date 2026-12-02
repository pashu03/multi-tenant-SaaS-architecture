"use client";

import { Plus, Sparkles } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import type { TaskSuggestion } from "@/lib/api/types";
import { useCreateTask, useSuggestTasks, useTimeZone } from "@/lib/productivity-queries";
import { formatDue, PriorityPill } from "./task-shared";

const MAX_TEXT = 20_000;

export function SuggestTasksDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        {open && <SuggestBody done={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SuggestBody({ done }: { done: () => void }) {
  const { workspaceId } = useWorkspaceContext();
  const tz = useTimeZone();
  const suggest = useSuggestTasks(workspaceId);
  const create = useCreateTask(workspaceId);
  const [text, setText] = useState("");
  const [suggestions, setSuggestions] = useState<TaskSuggestion[] | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState(false);
  const textId = useId();

  const run = (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    setSuggestions(null);
    suggest.mutate(text.trim(), {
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
    let failure: unknown = null;
    for (const index of [...chosen].sort((a, b) => a - b)) {
      const s = suggestions[index];
      try {
        await create.mutateAsync({
          title: s.title,
          description: s.description,
          priority: s.priority,
          due_at: s.due_at,
          source: { type: "ai", label: "AI suggestion" },
        });
        added += 1;
      } catch (error) {
        failure = error;
        break;
      }
    }
    setAdding(false);
    if (added) toast.success(added === 1 ? "1 task added" : `${added} tasks added`);
    if (failure) toast.error(errorMessage(failure));
    else done();
  };

  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle>Suggest tasks from text</DialogTitle>
        <DialogDescription>
          Paste an email, meeting notes or a message. The AI proposes action items; nothing is saved until you add
          them. Uses 1 AI credit.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={run} className="space-y-3">
        <Field>
          <FieldLabel htmlFor={textId}>Text</FieldLabel>
          <Textarea
            id={textId}
            value={text}
            maxLength={MAX_TEXT}
            rows={suggestions ? 3 : 7}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste meeting notes or an email…"
          />
          <FieldDescription>
            {text.length.toLocaleString()}/{MAX_TEXT.toLocaleString()} characters
          </FieldDescription>
        </Field>
        <div className="flex justify-end">
          <Button type="submit" variant={suggestions ? "outline" : "default"} disabled={!text.trim() || suggest.isPending}>
            {suggest.isPending ? <Spinner /> : <Sparkles />} {suggestions ? "Suggest again" : "Suggest tasks"}
          </Button>
        </div>
      </form>

      {suggest.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(suggest.error)}</AlertDescription>
        </Alert>
      )}

      {suggestions && suggestions.length === 0 && (
        <p className="text-sm text-muted-foreground">No action items found in that text.</p>
      )}

      {suggestions && suggestions.length > 0 && (
        <>
          <ul className="divide-y rounded-md border" aria-label="Suggested tasks">
            {suggestions.map((s, i) => {
              const id = `${textId}-s-${i}`;
              return (
                <li key={i} className="flex items-start gap-3 px-3 py-2.5">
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
                  <Label htmlFor={id} className="block min-w-0 flex-1 space-y-1 font-normal">
                    <span className="block text-sm font-medium break-words">{s.title}</span>
                    {s.description && (
                      <span className="line-clamp-2 block text-xs break-words text-muted-foreground">{s.description}</span>
                    )}
                    <span className="flex flex-wrap items-center gap-2">
                      <PriorityPill priority={s.priority} />
                      {s.due_at && <span className="text-xs text-muted-foreground">Due {formatDue(s.due_at, tz)}</span>}
                    </span>
                  </Label>
                </li>
              );
            })}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={done}>
              Cancel
            </Button>
            <Button onClick={addChosen} disabled={chosen.size === 0 || adding}>
              {adding ? <Spinner /> : <Plus />} Add {chosen.size} selected
            </Button>
          </DialogFooter>
        </>
      )}
    </div>
  );
}
