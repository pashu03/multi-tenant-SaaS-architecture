"use client";

import { ShieldAlert } from "lucide-react";
import { useMemo } from "react";
import { stringifyJson } from "@/components/common/json-view";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { McpTool, ToolDefinitionSnapshot } from "@/lib/api/types";
import { cn } from "@/lib/utils";

type DiffLine = { kind: "same" | "add" | "del"; text: string };

/** Minimal LCS line diff — fine for tool definitions (hundreds of lines at most). */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n").slice(0, 600);
  const b = after.split("\n").slice(0, 600);
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i++] });
    } else {
      out.push({ kind: "add", text: b[j++] });
    }
  }
  while (i < a.length) out.push({ kind: "del", text: a[i++] });
  while (j < b.length) out.push({ kind: "add", text: b[j++] });
  return out;
}

const FIELDS: { key: keyof ToolDefinitionSnapshot; label: string }[] = [
  { key: "title", label: "Title" },
  { key: "description", label: "Description" },
  { key: "input_schema", label: "Input schema" },
  { key: "output_schema", label: "Output schema" },
  { key: "annotations", label: "Annotations" },
];

function asText(value: unknown) {
  if (value === null || value === undefined) return "";
  return typeof value === "string" ? value : stringifyJson(value);
}

export function DefinitionDiff({ tool }: { tool: McpTool }) {
  const changes = useMemo(() => {
    const previous = tool.previous_definition ?? {};
    const current: ToolDefinitionSnapshot = {
      title: tool.title,
      description: tool.description,
      input_schema: tool.input_schema,
      output_schema: tool.output_schema,
      annotations: tool.annotations,
    };
    return FIELDS.map(({ key, label }) => {
      const before = asText(previous[key]);
      const after = asText(current[key]);
      return { key, label, changed: before !== after, lines: before !== after ? diffLines(before, after) : [] };
    }).filter((c) => c.changed);
  }, [tool]);

  if (!tool.previous_definition) {
    return <p className="text-sm text-muted-foreground">The previous definition isn&apos;t available for comparison.</p>;
  }
  if (changes.length === 0) {
    return <p className="text-sm text-muted-foreground">No differences in the compared fields (the change may be in metadata).</p>;
  }
  return (
    <div className="space-y-4">
      {changes.map((change) => (
        <div key={change.key} className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground uppercase">{change.label}</p>
          <pre
            className="max-h-72 overflow-auto rounded-md border bg-muted/30 py-1 font-mono text-xs leading-relaxed"
            tabIndex={0}
            aria-label={`${change.label} diff`}
          >
            {change.lines.map((line, index) => (
              <div
                key={index}
                className={cn(
                  "px-3 break-words whitespace-pre-wrap",
                  line.kind === "add" && "bg-success/10 text-success",
                  line.kind === "del" && "bg-danger/10 text-danger line-through decoration-danger/40",
                )}
              >
                <span aria-hidden className="mr-2 inline-block w-3 select-none text-muted-foreground">
                  {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
                </span>
                <span className="sr-only">{line.kind === "add" ? "added: " : line.kind === "del" ? "removed: " : ""}</span>
                {line.text || " "}
              </div>
            ))}
          </pre>
        </div>
      ))}
    </div>
  );
}

export function ReviewChangeDialog({
  tool,
  open,
  onOpenChange,
  onAcknowledge,
  pending,
  canManage,
}: {
  tool: McpTool | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAcknowledge: () => void;
  pending: boolean;
  canManage: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {tool && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldAlert className="size-4 text-danger" aria-hidden /> Definition changed
              </DialogTitle>
              <DialogDescription>
                <span className="font-mono">{tool.qualified_name}</span> changed since it was last reviewed, so it was
                disabled automatically. Check that the new description and schema still do what you expect — changed
                instructions in a tool description can be a sign of prompt injection.
              </DialogDescription>
            </DialogHeader>
            <DefinitionDiff tool={tool} />
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              {canManage && (
                <Button onClick={onAcknowledge} disabled={pending}>
                  {pending && <Spinner />}
                  Acknowledge change
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
