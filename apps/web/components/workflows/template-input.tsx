"use client";

import { Braces } from "lucide-react";
import { createContext, useContext, useRef, useState, type ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export interface VariableGroup {
  label: string;
  paths: string[];
}

/** Variables the current node may reference (trigger, earlier steps, run). */
export const VariablesContext = createContext<VariableGroup[]>([]);

function insertAt(value: string, text: string, start: number | null, end: number | null) {
  const s = start ?? value.length;
  const e = end ?? s;
  return { next: value.slice(0, s) + text + value.slice(e), caret: s + text.length };
}

/** "{ }" button listing variables; inserts `{{path}}` at the caret of the linked field. */
export function InsertVariable({
  onInsert,
  fieldLabel,
  className,
}: {
  onInsert: (token: string) => void;
  fieldLabel: string;
  className?: string;
}) {
  const groups = useContext(VariablesContext);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className={cn("text-muted-foreground", className)}
          aria-label={`Insert variable into ${fieldLabel}`}
          title="Insert variable"
        >
          <Braces />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="end">
        <Command>
          <CommandInput placeholder="Search variables…" />
          <CommandList className="max-h-64">
            <CommandEmpty>No variables yet. Connect earlier steps to this one.</CommandEmpty>
            {groups.map((g) => (
              <CommandGroup key={g.label} heading={g.label}>
                {g.paths.map((path) => (
                  <CommandItem
                    key={path}
                    value={path}
                    onSelect={() => {
                      onInsert(`{{${path}}}`);
                      setOpen(false);
                    }}
                    className="font-mono text-xs"
                  >
                    {`{{${path}}}`}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

type BaseProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  invalid?: boolean;
};

/** Single-line input that accepts `{{templates}}`. */
export function TemplateInput({
  id,
  label,
  value,
  onChange,
  placeholder,
  invalid,
  ...rest
}: BaseProps & Omit<ComponentProps<typeof Input>, "value" | "onChange" | "id">) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="relative">
      <Input
        ref={ref}
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        className="pr-9"
        {...rest}
      />
      <InsertVariable
        fieldLabel={label}
        className="absolute top-1/2 right-1 -translate-y-1/2"
        onInsert={(token) => {
          const el = ref.current;
          const { next, caret } = insertAt(value, token, el?.selectionStart ?? null, el?.selectionEnd ?? null);
          onChange(next);
          requestAnimationFrame(() => {
            el?.focus();
            el?.setSelectionRange(caret, caret);
          });
        }}
      />
    </div>
  );
}

/** Multi-line textarea that accepts `{{templates}}`. */
export function TemplateTextarea({
  id,
  label,
  value,
  onChange,
  placeholder,
  invalid,
  rows = 4,
  className,
}: BaseProps & { rows?: number; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="relative">
      <Textarea
        ref={ref}
        id={id}
        value={value}
        rows={rows}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        className={cn("pr-9 font-mono text-xs", className)}
      />
      <InsertVariable
        fieldLabel={label}
        className="absolute top-1.5 right-1"
        onInsert={(token) => {
          const el = ref.current;
          const { next, caret } = insertAt(value, token, el?.selectionStart ?? null, el?.selectionEnd ?? null);
          onChange(next);
          requestAnimationFrame(() => {
            el?.focus();
            el?.setSelectionRange(caret, caret);
          });
        }}
      />
    </div>
  );
}
