"use client";

import { AlertTriangle, KeyRound, Plus, RefreshCw, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { CopyButton } from "@/components/common/copy-button";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  JsonSchema,
  WorkflowIssue,
  WorkflowNode,
  WorkflowSchedule,
  WorkflowToolOption,
} from "@/lib/api/types";
import {
  browserTimezone,
  DELAY_UNITS,
  type DelayUnit,
  NODE_TYPES,
  OPERATORS,
  splitDelay,
  timezones,
  triggerKind,
  WEEKDAYS,
} from "@/lib/workflow-graph";
import { cn } from "@/lib/utils";
import { TemplateInput, TemplateTextarea } from "./template-input";

type Config = Record<string, unknown>;

export interface NodePanelProps {
  node: WorkflowNode;
  onChange: (node: WorkflowNode) => void;
  onDelete?: () => void;
  issues: WorkflowIssue[];
  workspaceId: string;
  toolOptions: WorkflowToolOption[] | undefined;
  toolOptionsLoading: boolean;
  /** Saved webhook URL (null until a webhook-triggered version is saved). */
  webhookUrl: string | null;
  savedTriggerKind: string;
  onRotateWebhook?: () => void;
  rotating?: boolean;
  readOnly?: boolean;
}

function str(v: unknown, fallback = ""): string {
  if (v === undefined || v === null) return fallback;
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function num(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Issues for this node, keyed by field ("config.url") with node-level ones under "". */
function useIssueMap(issues: WorkflowIssue[]) {
  return useMemo(() => {
    const map = new Map<string, string[]>();
    for (const issue of issues) {
      const key = issue.field ?? "";
      map.set(key, [...(map.get(key) ?? []), issue.message]);
    }
    return map;
  }, [issues]);
}

export function NodeConfigPanel(props: NodePanelProps) {
  const { node, onChange, onDelete, issues, readOnly } = props;
  const info = NODE_TYPES[node.type];
  const issueMap = useIssueMap(issues);
  const config = node.config ?? {};
  const setConfig = (patch: Config) => onChange({ ...node, config: { ...config, ...patch } });
  const fieldError = (field: string) => issueMap.get(field)?.join(" ");
  const p = `node-${node.id}`;

  const shared = { node, config, setConfig, fieldError, p, props };

  return (
    <fieldset disabled={readOnly} className="min-w-0 space-y-5">
      <div className="flex items-start gap-2.5">
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-md", info.tint)}>
          <info.icon className="size-4.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <legend className="text-sm font-semibold">{info.label}</legend>
          <p className="text-xs text-muted-foreground">{info.blurb}</p>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">id: {node.id}</p>
        </div>
        {onDelete && node.type !== "trigger" && !readOnly && (
          <Button type="button" variant="ghost" size="icon-sm" onClick={onDelete} aria-label={`Delete step ${node.id}`}>
            <Trash2 />
          </Button>
        )}
      </div>

      {(issueMap.get("") ?? []).length > 0 && (
        <div role="alert" className="flex gap-2 rounded-md border border-danger/30 bg-danger/5 p-2.5 text-xs">
          <AlertTriangle className="mt-px size-3.5 shrink-0 text-danger" aria-hidden />
          <ul className="space-y-0.5">
            {issueMap.get("")!.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}

      {node.type !== "trigger" && (
        <Field>
          <FieldLabel htmlFor={`${p}-label`}>Step name</FieldLabel>
          <Input
            id={`${p}-label`}
            value={node.label ?? ""}
            maxLength={80}
            placeholder={info.label}
            onChange={(e) => onChange({ ...node, label: e.target.value })}
          />
        </Field>
      )}

      {node.type === "trigger" && <TriggerFields {...shared} />}
      {node.type === "tool" && <ToolFields {...shared} />}
      {node.type === "ai" && <AiFields {...shared} />}
      {(node.type === "condition" || node.type === "filter") && <ConditionFields {...shared} />}
      {node.type === "transform" && <TransformFields {...shared} />}
      {node.type === "http" && <HttpFields {...shared} />}
      {node.type === "delay" && <DelayFields {...shared} />}
      {node.type === "approval" && (
        <TemplateField {...shared} field="message" label="Message to show when asking" multiline
          help="Shown in the run view next to the Approve and Reject buttons." />
      )}
      {node.type === "notify" && (
        <>
          <TemplateField {...shared} field="subject" label="Email subject" />
          <TemplateField {...shared} field="body" label="Email body" multiline
            help="Sent to you (the workflow's owner). In test mode it lands in the local test inbox." />
        </>
      )}
      {node.type === "output" && (
        <TemplateField {...shared} field="value" label="Result value" multiline
          help="Becomes the run's result. Use a single {{…}} to keep lists and objects as they are." />
      )}

      {node.type !== "trigger" && (
        <RetryFields node={node} onChange={onChange} p={p} fieldError={fieldError} />
      )}
    </fieldset>
  );
}

interface SharedProps {
  node: WorkflowNode;
  config: Config;
  setConfig: (patch: Config) => void;
  fieldError: (field: string) => string | undefined;
  p: string;
  props: NodePanelProps;
}

function TemplateField({
  config,
  setConfig,
  fieldError,
  p,
  field,
  label,
  multiline,
  help,
  placeholder,
}: SharedProps & { field: string; label: string; multiline?: boolean; help?: ReactNode; placeholder?: string }) {
  const id = `${p}-${field}`;
  const error = fieldError(`config.${field}`);
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {multiline ? (
        <TemplateTextarea id={id} label={label} value={str(config[field])} onChange={(v) => setConfig({ [field]: v })}
          invalid={Boolean(error)} placeholder={placeholder} />
      ) : (
        <TemplateInput id={id} label={label} value={str(config[field])} onChange={(v) => setConfig({ [field]: v })}
          invalid={Boolean(error)} placeholder={placeholder} />
      )}
      {help && <FieldDescription>{help}</FieldDescription>}
      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}

// ---------------------------------------------------------------- trigger

function TriggerFields({ config, setConfig, fieldError, p, props }: SharedProps) {
  const kind = triggerKind(config);
  const schedule = (config.schedule as WorkflowSchedule | undefined) ?? undefined;
  const tz = useMemo(() => timezones(), []);
  const setKind = (next: string) => {
    if (next === "schedule") {
      setConfig({ kind: next, schedule: schedule ?? { mode: "daily", time: "09:00", weekdays: [0, 1, 2, 3, 4], timezone: browserTimezone() } });
    } else {
      const rest: Config = { ...config, kind: next };
      delete rest.schedule;
      props.onChange({ ...props.node, config: rest });
    }
  };
  const setSchedule = (next: WorkflowSchedule) => setConfig({ schedule: next });
  const scheduleError = fieldError("config.schedule") ?? fieldError("config.kind");

  return (
    <div className="space-y-4">
      <Field>
        <FieldLabel>Starts</FieldLabel>
        <RadioGroup value={kind} onValueChange={setKind} className="gap-1.5" aria-label="Trigger">
          {[
            { value: "manual", label: "Manually", help: "When you press Run." },
            { value: "schedule", label: "On a schedule", help: "Every few minutes, or at a time of day." },
            { value: "webhook", label: "From a webhook", help: "When another service calls a secret URL." },
          ].map((o) => (
            <label key={o.value} htmlFor={`${p}-kind-${o.value}`}
              className="flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5">
              <RadioGroupItem id={`${p}-kind-${o.value}`} value={o.value} className="mt-0.5" />
              <span>
                <span className="block text-sm font-medium">{o.label}</span>
                <span className="block text-xs text-muted-foreground">{o.help}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </Field>

      {kind === "schedule" && (
        <div className="space-y-3 rounded-md border p-3">
          <RadioGroup
            value={schedule?.mode ?? "daily"}
            onValueChange={(mode) =>
              setSchedule(mode === "interval"
                ? { mode: "interval", every_minutes: 60 }
                : { mode: "daily", time: "09:00", weekdays: [0, 1, 2, 3, 4], timezone: browserTimezone() })
            }
            className="flex gap-4"
            aria-label="Schedule type"
          >
            <label htmlFor={`${p}-mode-daily`} className="flex items-center gap-2 text-sm">
              <RadioGroupItem id={`${p}-mode-daily`} value="daily" /> At a time of day
            </label>
            <label htmlFor={`${p}-mode-interval`} className="flex items-center gap-2 text-sm">
              <RadioGroupItem id={`${p}-mode-interval`} value="interval" /> Every N minutes
            </label>
          </RadioGroup>

          {schedule?.mode === "interval" ? (
            <Field>
              <FieldLabel htmlFor={`${p}-every`}>Every (minutes)</FieldLabel>
              <Input id={`${p}-every`} type="number" min={5} max={10080} value={schedule.every_minutes}
                onChange={(e) => setSchedule({ mode: "interval", every_minutes: Math.round(Number(e.target.value) || 0) })} />
              <FieldDescription>Between 5 minutes and 7 days (10080).</FieldDescription>
            </Field>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel htmlFor={`${p}-time`}>Time</FieldLabel>
                  <Input id={`${p}-time`} type="time" value={schedule?.mode === "daily" ? schedule.time : "09:00"}
                    onChange={(e) => schedule?.mode === "daily" && setSchedule({ ...schedule, time: e.target.value })} />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${p}-tz`}>Time zone</FieldLabel>
                  <Select
                    value={schedule?.mode === "daily" ? schedule.timezone : browserTimezone()}
                    onValueChange={(v) => schedule?.mode === "daily" && setSchedule({ ...schedule, timezone: v })}
                  >
                    <SelectTrigger id={`${p}-tz`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {tz.map((zone) => (
                        <SelectItem key={zone} value={zone}>
                          {zone}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <Field>
                <FieldLabel id={`${p}-days-label`}>Days</FieldLabel>
                <div role="group" aria-labelledby={`${p}-days-label`} className="flex flex-wrap gap-1">
                  {WEEKDAYS.map((day, index) => {
                    const days = schedule?.mode === "daily" ? (schedule.weekdays ?? []) : [];
                    const on = days.includes(index);
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          schedule?.mode === "daily" &&
                          setSchedule({ ...schedule, weekdays: on ? days.filter((d) => d !== index) : [...days, index].sort() })
                        }
                        className={cn(
                          "h-7 min-w-10 rounded-md border px-2 text-xs font-medium transition-colors",
                          on ? "border-primary/50 bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted",
                        )}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
                <FieldDescription>No days selected means every day.</FieldDescription>
              </Field>
            </>
          )}
          {scheduleError && <FieldError>{scheduleError}</FieldError>}
        </div>
      )}

      {kind === "webhook" && (
        <div className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">Webhook URL</p>
          {props.webhookUrl && props.savedTriggerKind === "webhook" ? (
            <>
              <div className="flex items-center gap-1">
                <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs" title={props.webhookUrl}>
                  {props.webhookUrl}
                </code>
                <CopyButton value={props.webhookUrl} label="Copy webhook URL" />
              </div>
              <p className="text-xs text-muted-foreground">
                POST JSON to this URL. The token in it is the password: keep it secret. Send an{" "}
                <code>Idempotency-Key</code> header to avoid duplicate runs.
              </p>
              {props.onRotateWebhook && (
                <Button type="button" size="sm" variant="outline" onClick={props.onRotateWebhook} disabled={props.rotating}>
                  <RefreshCw className={cn(props.rotating && "animate-spin")} /> Rotate URL
                </Button>
              )}
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Save the workflow to get its secret webhook URL.</p>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- tool

function ToolFields({ config, setConfig, fieldError, p, props }: SharedProps) {
  const toolKey = str(config.tool_key);
  const args = (config.arguments as Record<string, unknown> | undefined) ?? {};
  const options = props.toolOptions;
  const selected = options?.find((o) => o.key === toolKey);
  const byApp = useMemo(() => {
    const groups = new Map<string, WorkflowToolOption[]>();
    for (const o of options ?? []) groups.set(o.app, [...(groups.get(o.app) ?? []), o]);
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [options]);
  const keyError = fieldError("config.tool_key");

  return (
    <div className="space-y-4">
      <Field data-invalid={keyError ? true : undefined}>
        <FieldLabel htmlFor={`${p}-tool`}>Action</FieldLabel>
        {props.toolOptionsLoading ? (
          <Skeleton className="h-8 w-full" />
        ) : (
          <Select value={toolKey || undefined} onValueChange={(v) => setConfig({ tool_key: v, arguments: {} })}>
            <SelectTrigger id={`${p}-tool`} className="w-full" aria-invalid={keyError ? true : undefined}>
              <SelectValue placeholder="Choose an action…" />
            </SelectTrigger>
            <SelectContent className="max-h-80">
              {byApp.map(([app, items]) => (
                <SelectGroup key={app}>
                  <SelectLabel>{app}</SelectLabel>
                  {items.map((o) => (
                    <SelectItem key={o.key} value={o.key}>
                      {o.title}
                      <span className="ml-1 text-xs text-muted-foreground">{o.read_only ? "· read-only" : "· writes"}</span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
              {toolKey && !selected && (
                <SelectGroup>
                  <SelectLabel>Not available to you</SelectLabel>
                  <SelectItem value={toolKey}>{toolKey}</SelectItem>
                </SelectGroup>
              )}
            </SelectContent>
          </Select>
        )}
        {!props.toolOptionsLoading && (options?.length ?? 0) === 0 && (
          <FieldDescription>
            No actions yet.{" "}
            <Link href={`/w/${props.workspaceId}/applications`} className="font-medium text-primary hover:underline">
              Connect an app
            </Link>{" "}
            or enable MCP tools first.
          </FieldDescription>
        )}
        {toolKey && options && !selected && (
          <p className="flex items-start gap-1.5 text-xs text-warning">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            This action isn&apos;t available to you right now (app not connected or tool disabled). The run will fail at this step.
          </p>
        )}
        {keyError && <FieldError>{keyError}</FieldError>}
      </Field>

      {selected && (
        <div className="flex flex-wrap gap-1">
          <Pill>{selected.app}</Pill>
          {selected.read_only ? <Pill>Read-only</Pill> : <Pill tone="warning">Writes</Pill>}
          {selected.needs_approval && <Pill tone="warning">Asks for approval</Pill>}
        </div>
      )}
      {selected?.description && <p className="text-xs text-muted-foreground">{selected.description}</p>}

      {toolKey && (
        <ArgumentFields
          schema={selected?.input_schema}
          values={args}
          onChange={(next) => setConfig({ arguments: next })}
          p={p}
          fieldError={fieldError}
        />
      )}

      <div className="flex items-start justify-between gap-3 rounded-md border p-3">
        <label htmlFor={`${p}-approval`} className="text-sm">
          <span className="block font-medium">Always ask before running</span>
          <span className="block text-xs text-muted-foreground">
            The run pauses until you approve this action{selected && !selected.read_only ? "" : ", even for lookups"}.
            Writes that the tool&apos;s policy marks for approval always ask.
          </span>
        </label>
        <Switch id={`${p}-approval`} checked={config.require_approval === true}
          onCheckedChange={(v) => setConfig({ require_approval: v })} />
      </div>
    </div>
  );
}

function schemaType(schema: JsonSchema | undefined): string {
  const t = schema?.type;
  if (Array.isArray(t)) return t.find((x) => x !== "null") ?? "string";
  return t ?? (schema?.enum ? "string" : "string");
}

function ArgumentFields({
  schema,
  values,
  onChange,
  p,
  fieldError,
}: {
  schema: JsonSchema | undefined;
  values: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  p: string;
  fieldError: (field: string) => string | undefined;
}) {
  const properties = schema?.properties ?? {};
  const required = new Set(schema?.required ?? []);
  const names = Object.keys(properties).sort((a, b) => Number(required.has(b)) - Number(required.has(a)));
  const extra = Object.keys(values).filter((k) => !(k in properties));
  const set = (name: string, value: unknown) => {
    const next = { ...values };
    if (value === "" || value === undefined) delete next[name];
    else next[name] = value;
    onChange(next);
  };

  if (!schema) {
    return (
      <Field>
        <FieldLabel htmlFor={`${p}-args-json`}>Arguments (JSON)</FieldLabel>
        <JsonArgumentsEditor id={`${p}-args-json`} values={values} onChange={onChange} />
        <FieldDescription>This action&apos;s fields aren&apos;t known, so edit the arguments as JSON.</FieldDescription>
      </Field>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Inputs</p>
      {names.length === 0 && <p className="text-xs text-muted-foreground">This action takes no inputs.</p>}
      {[...names, ...extra].map((name) => {
        const prop = properties[name];
        const type = schemaType(prop);
        const id = `${p}-arg-${name}`;
        const label = `${name}${required.has(name) ? " *" : ""}`;
        const error = fieldError(`config.arguments.${name}`);
        const value = values[name];
        let control: ReactNode;
        if (prop?.enum && prop.enum.length > 0) {
          control = (
            <Select value={value === undefined ? undefined : String(value)} onValueChange={(v) => set(name, v)}>
              <SelectTrigger id={id} className="w-full">
                <SelectValue placeholder="Default" />
              </SelectTrigger>
              <SelectContent>
                {prop.enum.map((option) => (
                  <SelectItem key={String(option)} value={String(option)}>
                    {String(option)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          );
        } else if (type === "boolean") {
          control = (
            <Select value={value === undefined ? "__default" : String(value)}
              onValueChange={(v) => set(name, v === "__default" ? undefined : v === "true")}>
              <SelectTrigger id={id} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__default">Default</SelectItem>
                <SelectItem value="true">Yes</SelectItem>
                <SelectItem value="false">No</SelectItem>
              </SelectContent>
            </Select>
          );
        } else if (type === "object" || type === "array") {
          control = (
            <TemplateTextarea id={id} label={name} rows={3} value={str(value)}
              onChange={(v) => {
                const trimmed = v.trim();
                if ((trimmed.startsWith("[") || trimmed.startsWith("{")) && !trimmed.includes("{{")) {
                  try {
                    set(name, JSON.parse(trimmed));
                    return;
                  } catch {
                    /* keep text until it parses */
                  }
                }
                set(name, v);
              }}
              placeholder={type === "array" ? '["a", "b"] or {{steps.x.data.items}}' : '{"key": "value"}'} />
          );
        } else {
          control = (
            <TemplateInput id={id} label={name} value={str(value)} onChange={(v) => set(name, v)} invalid={Boolean(error)}
              inputMode={type === "integer" || type === "number" ? "decimal" : undefined}
              placeholder={prop?.default !== undefined ? `Default: ${str(prop.default)}` : undefined} />
          );
        }
        return (
          <Field key={name} data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor={id} className="font-mono text-xs">
              {label}
              {type !== "string" && <span className="ml-1 font-sans font-normal text-muted-foreground">({type})</span>}
            </FieldLabel>
            {control}
            {prop?.description && <FieldDescription>{prop.description}</FieldDescription>}
            {!prop && <FieldDescription>Not in this action&apos;s current inputs.</FieldDescription>}
            {error && <FieldError>{error}</FieldError>}
          </Field>
        );
      })}
    </div>
  );
}

function JsonArgumentsEditor({ id, values, onChange }: { id: string; values: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }) {
  const [text, setText] = useState(() => JSON.stringify(values, null, 2));
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Textarea id={id} rows={5} className="font-mono text-xs" value={text}
        onChange={(e) => {
          setText(e.target.value);
          try {
            const parsed = JSON.parse(e.target.value || "{}");
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              setError(null);
              onChange(parsed as Record<string, unknown>);
            } else setError("Use a JSON object.");
          } catch {
            setError("Not valid JSON yet.");
          }
        }} />
      {error && <FieldError>{error}</FieldError>}
    </>
  );
}

// ---------------------------------------------------------------- ai

function AiFields(shared: SharedProps) {
  const { config, setConfig, p } = shared;
  return (
    <div className="space-y-4">
      <TemplateField {...shared} field="prompt" label="Prompt" multiline
        placeholder="Summarise these pull requests for a weekly report: {{steps.prs.data}}"
        help="Uses one AI credit per run of this step." />
      <TemplateField {...shared} field="system" label="Instructions (optional)" multiline
        placeholder="You write short, factual summaries." />
      <Field>
        <FieldLabel>Answer format</FieldLabel>
        <RadioGroup value={str(config.output, "text")} onValueChange={(v) => setConfig({ output: v })} className="flex gap-4" aria-label="Answer format">
          <label htmlFor={`${p}-out-text`} className="flex items-center gap-2 text-sm">
            <RadioGroupItem id={`${p}-out-text`} value="text" /> Text
          </label>
          <label htmlFor={`${p}-out-json`} className="flex items-center gap-2 text-sm">
            <RadioGroupItem id={`${p}-out-json`} value="json" /> JSON
          </label>
        </RadioGroup>
        <FieldDescription>JSON answers are parsed into <code>json</code> for later steps.</FieldDescription>
      </Field>
    </div>
  );
}

// ---------------------------------------------------------------- condition / filter

function ConditionFields(shared: SharedProps) {
  const { config, setConfig, fieldError, p, node } = shared;
  const operator = str(config.operator, "equals");
  const unary = OPERATORS.find((o) => o.value === operator)?.unary;
  return (
    <div className="space-y-4">
      <TemplateField {...shared} field="left" label="Value to check" placeholder="{{steps.prs.data.pull_requests}}" />
      <Field data-invalid={fieldError("config.operator") ? true : undefined}>
        <FieldLabel htmlFor={`${p}-op`}>Check</FieldLabel>
        <Select value={operator} onValueChange={(v) => setConfig({ operator: v })}>
          <SelectTrigger id={`${p}-op`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {OPERATORS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {!unary && <TemplateField {...shared} field="right" label="Compare with" />}
      <p className="text-xs text-muted-foreground">
        {node.type === "condition"
          ? "Connect the green handle for the true path and the red one for the false path."
          : "When the check fails, the steps after this one are skipped. That isn't an error."}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- transform

function TransformFields({ config, setConfig, fieldError, p }: SharedProps) {
  const fields = ((config.fields as { key?: string; value?: unknown }[] | undefined) ?? []).map((f) => ({
    key: f.key ?? "",
    value: str(f.value),
  }));
  const update = (next: { key: string; value: string }[]) => setConfig({ fields: next });
  return (
    <div className="space-y-3">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Fields</p>
      {fields.map((f, index) => (
        <div key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-start gap-1.5">
          <Input aria-label={`Field ${index + 1} name`} value={f.key} placeholder="name"
            onChange={(e) => update(fields.map((x, i) => (i === index ? { ...x, key: e.target.value } : x)))} />
          <TemplateInput id={`${p}-field-${index}`} label={`Field ${index + 1} value`} value={f.value}
            onChange={(v) => update(fields.map((x, i) => (i === index ? { ...x, value: v } : x)))} />
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove field ${index + 1}`}
            onClick={() => update(fields.filter((_, i) => i !== index))}>
            <X />
          </Button>
        </div>
      ))}
      <Button type="button" size="sm" variant="outline" disabled={fields.length >= 30}
        onClick={() => update([...fields, { key: "", value: "" }])}>
        <Plus /> Add field
      </Button>
      {fieldError("config.fields") && <FieldError>{fieldError("config.fields")}</FieldError>}
    </div>
  );
}

// ---------------------------------------------------------------- http

interface SecretHeader {
  name?: string;
  value?: string;
  has_value?: boolean;
  hint?: string;
}

function HttpFields(shared: SharedProps) {
  const { config, setConfig, fieldError, p } = shared;
  const headers = Object.entries((config.headers as Record<string, unknown> | undefined) ?? {}).map(([k, v]) => ({
    key: k,
    value: str(v),
  }));
  const [rows, setRows] = useState(headers.length ? headers : []);
  const commitHeaders = (next: { key: string; value: string }[]) => {
    setRows(next);
    setConfig({ headers: Object.fromEntries(next.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value])) });
  };
  const secret = (config.secret_header as SecretHeader | null | undefined) ?? null;
  const [replacing, setReplacing] = useState(false);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
        <Field>
          <FieldLabel htmlFor={`${p}-method`}>Method</FieldLabel>
          <Select value={str(config.method, "GET")} onValueChange={(v) => setConfig({ method: v })}>
            <SelectTrigger id={`${p}-method`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <TemplateField {...shared} field="url" label="URL" placeholder="https://api.example.com/items" />
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Headers</p>
        {rows.map((row, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] gap-1.5">
            <Input aria-label={`Header ${index + 1} name`} value={row.key} placeholder="Accept"
              onChange={(e) => commitHeaders(rows.map((r, i) => (i === index ? { ...r, key: e.target.value } : r)))} />
            <TemplateInput id={`${p}-header-${index}`} label={`Header ${index + 1} value`} value={row.value}
              onChange={(v) => commitHeaders(rows.map((r, i) => (i === index ? { ...r, value: v } : r)))} />
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove header ${index + 1}`}
              onClick={() => commitHeaders(rows.filter((_, i) => i !== index))}>
              <X />
            </Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" onClick={() => setRows([...rows, { key: "", value: "" }])}>
          <Plus /> Add header
        </Button>
        {fieldError("config.headers") && <FieldError>{fieldError("config.headers")}</FieldError>}
      </div>

      <div className="space-y-2 rounded-md border p-3">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <KeyRound className="size-3.5 text-muted-foreground" aria-hidden /> Secret header
        </p>
        <p className="text-xs text-muted-foreground">
          For API keys and tokens. Stored encrypted, never shown again and never exported.
        </p>
        {secret?.has_value && !replacing ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{secret.name}</code>
            <span className="text-xs text-muted-foreground">stored {secret.hint ?? "••••"}</span>
            <Button type="button" size="xs" variant="outline" onClick={() => setReplacing(true)}>
              Replace
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setConfig({ secret_header: null })}>
              Remove
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-1.5">
            <Input aria-label="Secret header name" placeholder="Authorization" value={secret?.name ?? ""}
              onChange={(e) => setConfig({ secret_header: { name: e.target.value, value: secret?.value ?? "" } })} />
            <Input aria-label="Secret header value" type="password" autoComplete="off" placeholder="Bearer …"
              value={secret?.value ?? ""}
              onChange={(e) => setConfig({ secret_header: { name: secret?.name ?? "", value: e.target.value } })} />
          </div>
        )}
        {fieldError("config.secret_header") && <FieldError>{fieldError("config.secret_header")}</FieldError>}
      </div>

      <TemplateField {...shared} field="body" label="Body" multiline
        placeholder='{"text": "{{steps.summary.text}}"}' help="Sent as JSON when it is valid JSON, otherwise as text." />

      <div className="grid grid-cols-2 gap-3">
        <Field>
          <FieldLabel htmlFor={`${p}-timeout`}>Timeout (seconds)</FieldLabel>
          <Input id={`${p}-timeout`} type="number" min={1} max={60} value={num(config.timeout_seconds, 20)}
            onChange={(e) => setConfig({ timeout_seconds: Math.min(60, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
        </Field>
        <div className="flex items-end justify-between gap-2 pb-1">
          <label htmlFor={`${p}-fail`} className="text-sm">Fail on 4xx/5xx</label>
          <Switch id={`${p}-fail`} checked={config.fail_on_error !== false}
            onCheckedChange={(v) => setConfig({ fail_on_error: v })} />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- delay

function DelayFields({ config, setConfig, fieldError, p }: SharedProps) {
  const seconds = num(config.seconds, 300);
  const initial = splitDelay(seconds);
  const [unit, setUnit] = useState<DelayUnit>(initial.unit);
  const factor = DELAY_UNITS.find((u) => u.value === unit)!.factor;
  const amount = seconds / factor;
  const error = fieldError("config.seconds");
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={`${p}-amount`}>Wait for</FieldLabel>
      <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-2">
        <Input id={`${p}-amount`} type="number" min={1} value={Number.isInteger(amount) ? amount : Number(amount.toFixed(2))}
          onChange={(e) => setConfig({ seconds: Math.max(1, Math.round((Number(e.target.value) || 0) * factor)) })} />
        <Select value={unit} onValueChange={(v) => setUnit(v as DelayUnit)}>
          <SelectTrigger aria-label="Unit" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DELAY_UNITS.map((u) => (
              <SelectItem key={u.value} value={u.value}>
                {u.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <FieldDescription>Up to 7 days. The run waits durably and continues after restarts.</FieldDescription>
      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}

// ---------------------------------------------------------------- retry

function RetryFields({
  node,
  onChange,
  p,
  fieldError,
}: {
  node: WorkflowNode;
  onChange: (n: WorkflowNode) => void;
  p: string;
  fieldError: (field: string) => string | undefined;
}) {
  const attempts = node.retry?.max_attempts ?? 1;
  const backoff = node.retry?.backoff_seconds ?? 10;
  const setRetry = (patch: Partial<{ max_attempts: number; backoff_seconds: number }>) =>
    onChange({ ...node, retry: { max_attempts: attempts, backoff_seconds: backoff, ...patch } });
  const error = fieldError("retry") ?? fieldError("retry.max_attempts") ?? fieldError("retry.backoff_seconds");
  return (
    <details className="group rounded-md border" open={attempts > 1}>
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium select-none">
        Retries {attempts > 1 ? `· up to ${attempts} attempts` : "· off"}
      </summary>
      <div className="grid grid-cols-2 gap-3 border-t p-3">
        <Field>
          <FieldLabel htmlFor={`${p}-attempts`}>Attempts</FieldLabel>
          <Input id={`${p}-attempts`} type="number" min={1} max={5} value={attempts}
            onChange={(e) => setRetry({ max_attempts: Math.min(5, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${p}-backoff`}>First wait (s)</FieldLabel>
          <Input id={`${p}-backoff`} type="number" min={1} max={3600} value={backoff}
            onChange={(e) => setRetry({ backoff_seconds: Math.min(3600, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
        </Field>
        <p className="col-span-2 text-xs text-muted-foreground">
          The wait doubles after each attempt. Actions that send or change something are never retried automatically, so
          they can&apos;t happen twice.
        </p>
        {error && <FieldError className="col-span-2">{error}</FieldError>}
      </div>
    </details>
  );
}
