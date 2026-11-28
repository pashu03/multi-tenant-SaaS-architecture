"use client";

import { Braces, Play } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { JsonSchema } from "@/lib/api/types";

type Kind = "string" | "number" | "integer" | "boolean" | "enum" | "json";

interface FieldSpec {
  name: string;
  schema: JsonSchema;
  kind: Kind;
  required: boolean;
  label: string;
}

function primaryType(schema: JsonSchema): string | undefined {
  if (Array.isArray(schema.type)) return schema.type.find((t) => t !== "null");
  return schema.type;
}

/** Auto-generated titles ("A" for `a`, "Due Date" for `due_date`) add nothing; compare loosely. */
function normalizeTitle(value: string) {
  return value.toLowerCase().replace(/[\s_-]+/g, "");
}

function kindOf(schema: JsonSchema): Kind {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return "enum";
  const type = primaryType(schema);
  if (type === "string") return "string";
  if (type === "number") return "number";
  if (type === "integer") return "integer";
  if (type === "boolean") return "boolean";
  return "json";
}

export function fieldsFromSchema(schema: JsonSchema | null | undefined): FieldSpec[] | null {
  if (!schema || typeof schema !== "object") return [];
  const properties = schema.properties;
  if (!properties || typeof properties !== "object") {
    // A schema without properties is either "no arguments" or something we can't map to fields.
    return primaryType(schema) === "object" || schema.type === undefined ? [] : null;
  }
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  return Object.entries(properties).map(([name, prop]) => ({
    name,
    schema: prop ?? {},
    kind: kindOf(prop ?? {}),
    required: required.has(name),
    label: (prop?.title as string | undefined) ?? name,
  }));
}

type Values = Record<string, string | boolean>;

function initialValues(fields: FieldSpec[]): Values {
  const values: Values = {};
  for (const field of fields) {
    const def = field.schema.default;
    if (field.kind === "boolean") values[field.name] = typeof def === "boolean" ? def : false;
    else if (field.kind === "json") values[field.name] = def !== undefined ? JSON.stringify(def, null, 2) : "";
    else if (field.kind === "enum") values[field.name] = def !== undefined ? JSON.stringify(def) : "";
    else values[field.name] = def !== undefined && def !== null ? String(def) : "";
  }
  return values;
}

/** Convert form values into tool arguments, validating against the (subset of) JSON Schema. */
export function buildArguments(fields: FieldSpec[], values: Values) {
  const args: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = values[field.name];
    const s = field.schema;
    if (field.kind === "boolean") {
      // Only send optional booleans when the user turned them on or a default exists.
      if (field.required || raw === true || s.default !== undefined) args[field.name] = raw === true;
      continue;
    }
    const text = typeof raw === "string" ? raw : "";
    if (text.trim() === "") {
      if (field.required) errors[field.name] = "Required";
      continue;
    }
    if (field.kind === "string") {
      if (typeof s.minLength === "number" && text.length < s.minLength) errors[field.name] = `At least ${s.minLength} characters`;
      else if (typeof s.maxLength === "number" && text.length > s.maxLength) errors[field.name] = `At most ${s.maxLength} characters`;
      else if (typeof s.pattern === "string") {
        try {
          if (!new RegExp(s.pattern, "u").test(text)) errors[field.name] = `Must match ${s.pattern}`;
        } catch {
          /* invalid pattern from the server — let the backend validate */
        }
      }
      args[field.name] = text;
    } else if (field.kind === "number" || field.kind === "integer") {
      const num = Number(text);
      if (!Number.isFinite(num)) errors[field.name] = "Enter a number";
      else if (field.kind === "integer" && !Number.isInteger(num)) errors[field.name] = "Enter a whole number";
      else if (typeof s.minimum === "number" && num < s.minimum) errors[field.name] = `Minimum ${s.minimum}`;
      else if (typeof s.maximum === "number" && num > s.maximum) errors[field.name] = `Maximum ${s.maximum}`;
      args[field.name] = num;
    } else if (field.kind === "enum") {
      try {
        args[field.name] = JSON.parse(text);
      } catch {
        errors[field.name] = "Pick a value";
      }
    } else {
      try {
        args[field.name] = JSON.parse(text);
      } catch {
        errors[field.name] = "Enter valid JSON";
      }
    }
  }
  return { args, errors };
}

export function SchemaForm({
  schema,
  pending,
  disabledReason,
  onSubmit,
}: {
  schema: JsonSchema | null;
  pending: boolean;
  disabledReason?: string | null;
  onSubmit: (args: Record<string, unknown>) => void;
}) {
  const fields = useMemo(() => fieldsFromSchema(schema), [schema]);
  const supported = fields !== null;
  const [rawMode, setRawMode] = useState(!supported);
  const [values, setValues] = useState<Values>(() => initialValues(fields ?? []));
  const [raw, setRaw] = useState("{}");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const baseId = useId();

  const submit = () => {
    if (rawMode) {
      try {
        const parsed: unknown = JSON.parse(raw || "{}");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setErrors({ __raw: "Arguments must be a JSON object" });
          return;
        }
        const required = Array.isArray(schema?.required) ? schema.required : [];
        const missing = required.filter((name) => !(name in (parsed as Record<string, unknown>)));
        if (missing.length) {
          setErrors({ __raw: `Missing required: ${missing.join(", ")}` });
          return;
        }
        setErrors({});
        onSubmit(parsed as Record<string, unknown>);
      } catch {
        setErrors({ __raw: "Enter valid JSON" });
      }
      return;
    }
    const result = buildArguments(fields ?? [], values);
    setErrors(result.errors);
    if (Object.keys(result.errors).length === 0) onSubmit(result.args);
  };

  const toggleMode = () => {
    if (!rawMode) {
      const { args } = buildArguments(fields ?? [], values);
      setRaw(JSON.stringify(args, null, 2));
    }
    setErrors({});
    setRawMode((m) => !m);
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="space-y-4"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Arguments</p>
        {supported && (
          <Button type="button" variant="ghost" size="xs" onClick={toggleMode}>
            <Braces /> {rawMode ? "Use form" : "Edit as JSON"}
          </Button>
        )}
      </div>

      {rawMode ? (
        <Field data-invalid={Boolean(errors.__raw)}>
          <Textarea
            aria-label="Arguments JSON"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            rows={8}
            className="font-mono text-xs"
            spellCheck={false}
            aria-invalid={Boolean(errors.__raw)}
          />
          {!supported && <FieldDescription>This schema can&apos;t be mapped to a form, so enter the arguments as JSON.</FieldDescription>}
          <FieldError>{errors.__raw}</FieldError>
        </Field>
      ) : fields && fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">This tool takes no arguments.</p>
      ) : (
        <div className="space-y-3">
          {fields?.map((field) => {
            const id = `${baseId}-${field.name}`;
            const error = errors[field.name];
            const description = field.schema.description;
            return (
              <Field key={field.name} data-invalid={Boolean(error)}>
                <div className="flex flex-wrap items-baseline gap-x-1.5">
                  <FieldLabel htmlFor={id} className="gap-0.5 font-mono text-xs">
                    {field.name}
                    {field.required && (
                      <>
                        <span className="text-danger" aria-hidden>
                          *
                        </span>
                        <span className="sr-only"> (required)</span>
                      </>
                    )}
                  </FieldLabel>
                  <span className="text-[11px] text-muted-foreground">
                    {field.kind === "json" ? (primaryType(field.schema) ?? "json") : field.kind}
                    {field.label !== field.name && normalizeTitle(field.label) !== normalizeTitle(field.name) && ` · ${field.label}`}
                  </span>
                </div>
                {field.kind === "boolean" ? (
                  <Switch
                    id={id}
                    checked={values[field.name] === true}
                    onCheckedChange={(checked) => setValues((v) => ({ ...v, [field.name]: checked }))}
                  />
                ) : field.kind === "enum" ? (
                  <Select
                    value={typeof values[field.name] === "string" && values[field.name] !== "" ? (values[field.name] as string) : undefined}
                    onValueChange={(value) => setValues((v) => ({ ...v, [field.name]: value }))}
                  >
                    <SelectTrigger id={id} className="w-full" aria-invalid={Boolean(error)}>
                      <SelectValue placeholder="Select a value" />
                    </SelectTrigger>
                    <SelectContent>
                      {(field.schema.enum ?? []).map((option) => {
                        const encoded = JSON.stringify(option);
                        return (
                          <SelectItem key={encoded} value={encoded}>
                            {typeof option === "string" ? option : encoded}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                ) : field.kind === "json" ? (
                  <Textarea
                    id={id}
                    rows={3}
                    className="font-mono text-xs"
                    spellCheck={false}
                    placeholder={primaryType(field.schema) === "array" ? "[]" : "{}"}
                    value={values[field.name] as string}
                    aria-invalid={Boolean(error)}
                    onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
                  />
                ) : (
                  <Input
                    id={id}
                    type={field.kind === "string" ? "text" : "number"}
                    step={field.kind === "integer" ? 1 : "any"}
                    value={values[field.name] as string}
                    aria-invalid={Boolean(error)}
                    onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
                  />
                )}
                {description && <FieldDescription className="text-xs whitespace-pre-wrap">{description}</FieldDescription>}
                <FieldError>{error}</FieldError>
              </Field>
            );
          })}
        </div>
      )}

      {disabledReason ? (
        <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{disabledReason}</p>
      ) : (
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner /> : <Play />} Run tool
        </Button>
      )}
    </form>
  );
}
