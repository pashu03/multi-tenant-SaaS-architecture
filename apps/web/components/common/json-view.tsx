"use client";

import { useMemo } from "react";
import { CopyButton } from "@/components/common/copy-button";
import { cn } from "@/lib/utils";

export function stringifyJson(value: unknown): string {
  if (value === undefined) return "undefined";
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Renders JSON or text as escaped, preformatted text. React escapes all
 * content, so untrusted tool output can never inject markup.
 */
export function JsonView({
  value,
  text,
  className,
  maxHeight = "24rem",
  label,
  copy = true,
}: {
  value?: unknown;
  text?: string;
  className?: string;
  maxHeight?: string;
  label?: string;
  copy?: boolean;
}) {
  const content = useMemo(() => (text !== undefined ? text : stringifyJson(value)), [text, value]);
  return (
    <div className={cn("group relative rounded-md border bg-muted/40", className)}>
      {(label || copy) && (
        <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
          <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
          {copy && <CopyButton value={content} label="Copy" />}
        </div>
      )}
      <pre
        className="overflow-auto px-3 py-2 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap"
        style={{ maxHeight }}
        tabIndex={0}
      >
        {content}
      </pre>
    </div>
  );
}
