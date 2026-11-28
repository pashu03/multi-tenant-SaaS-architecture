"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Info, Plus, Trash2 } from "lucide-react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { fieldErrorMap, isApiError } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import type { McpAuthInput, McpServer, McpServerInput } from "@/lib/api/types";
import { useCreateServer, useUpdateServer } from "@/lib/queries";
import { cn } from "@/lib/utils";

const BLOCKED_HEADERS = [
  "host",
  "cookie",
  "authorization",
  "content-length",
  "transfer-encoding",
  "connection",
  "mcp-session-id",
];
const BLOCKED_PREFIXES = ["proxy-", "x-forwarded-"];
const HEADER_NAME_RE = /^[A-Za-z0-9-]{1,64}$/;

export function headerNameProblem(name: string): string | null {
  const lower = name.trim().toLowerCase();
  if (!HEADER_NAME_RE.test(name.trim())) return "Use letters, numbers and dashes only (max 64)";
  if (BLOCKED_HEADERS.includes(lower) || BLOCKED_PREFIXES.some((p) => lower.startsWith(p))) {
    return "This header can't be set on MCP requests";
  }
  return null;
}

const schema = z
  .object({
    name: z.string().trim().min(1, "Enter a name").max(80, "Use at most 80 characters"),
    description: z.string().trim().max(500, "Use at most 500 characters"),
    url: z.string().trim().min(1, "Enter the server URL"),
    transport: z.enum(["streamable_http", "sse"]),
    auth_mode: z.enum(["keep", "none", "bearer", "api_key"]),
    bearer_token: z.string(),
    api_key_header: z.string().trim(),
    api_key: z.string(),
    headers_mode: z.enum(["keep", "replace"]),
    headers: z.array(z.object({ key: z.string().trim(), value: z.string() })),
    timeout_seconds: z
      .number({ error: "Enter a number of seconds" })
      .int("Use whole seconds")
      .min(1, "At least 1 second")
      .max(300, "At most 300 seconds"),
    cap_tools: z.boolean(),
    cap_resources: z.boolean(),
    cap_prompts: z.boolean(),
  })
  .superRefine((v, ctx) => {
    try {
      const parsed = new URL(v.url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        ctx.addIssue({ code: "custom", path: ["url"], message: "Use an https:// URL" });
      }
      if (parsed.username || parsed.password) {
        ctx.addIssue({ code: "custom", path: ["url"], message: "Don't embed credentials in the URL — use the authentication settings" });
      }
    } catch {
      ctx.addIssue({ code: "custom", path: ["url"], message: "Enter a valid URL, e.g. https://mcp.example.com/mcp" });
    }
    if (v.auth_mode === "bearer" && !v.bearer_token.trim()) {
      ctx.addIssue({ code: "custom", path: ["bearer_token"], message: "Enter the bearer token" });
    }
    if (v.auth_mode === "api_key") {
      if (!v.api_key.trim()) ctx.addIssue({ code: "custom", path: ["api_key"], message: "Enter the API key" });
      const problem = headerNameProblem(v.api_key_header);
      if (problem) ctx.addIssue({ code: "custom", path: ["api_key_header"], message: problem });
    }
    if (v.headers_mode === "replace") {
      const seen = new Set<string>();
      v.headers.forEach((h, i) => {
        if (!h.key && !h.value) return;
        const problem = h.key ? headerNameProblem(h.key) : "Enter a header name";
        if (problem) ctx.addIssue({ code: "custom", path: ["headers", i, "key"], message: problem });
        const lower = h.key.toLowerCase();
        if (seen.has(lower)) ctx.addIssue({ code: "custom", path: ["headers", i, "key"], message: "Duplicate header" });
        seen.add(lower);
      });
    }
  });

type Values = z.infer<typeof schema>;

function defaultsFor(server?: McpServer): Values {
  return {
    name: server?.name ?? "",
    description: server?.description ?? "",
    url: server?.url ?? "",
    transport: server?.transport ?? "streamable_http",
    auth_mode: server ? "keep" : "none",
    bearer_token: "",
    api_key_header: "X-API-Key",
    api_key: "",
    headers_mode: server ? "keep" : "replace",
    headers: [],
    timeout_seconds: server?.timeout_seconds ?? 30,
    cap_tools: server?.enabled_capabilities.tools ?? true,
    cap_resources: server?.enabled_capabilities.resources ?? true,
    cap_prompts: server?.enabled_capabilities.prompts ?? true,
  };
}

function toPayload(values: Values, isEdit: boolean): McpServerInput {
  const payload: McpServerInput = {
    name: values.name,
    description: values.description || null,
    url: values.url,
    transport: values.transport,
    timeout_seconds: values.timeout_seconds,
    enabled_capabilities: { tools: values.cap_tools, resources: values.cap_resources, prompts: values.cap_prompts },
  };
  let auth: McpAuthInput | undefined;
  if (values.auth_mode === "none") auth = { type: "none" };
  if (values.auth_mode === "bearer") auth = { type: "bearer", token: values.bearer_token.trim() };
  if (values.auth_mode === "api_key")
    auth = { type: "api_key", header_name: values.api_key_header, api_key: values.api_key.trim() };
  if (auth || !isEdit) payload.auth = auth ?? { type: "none" };
  if (values.headers_mode === "replace") {
    payload.custom_headers = Object.fromEntries(values.headers.filter((h) => h.key).map((h) => [h.key, h.value]));
  }
  return payload;
}

const FIELD_MAP: Record<string, keyof Values> = {
  name: "name",
  description: "description",
  url: "url",
  transport: "transport",
  "auth.token": "bearer_token",
  "auth.api_key": "api_key",
  "auth.header_name": "api_key_header",
  timeout_seconds: "timeout_seconds",
};

export function ServerFormDialog({
  workspaceId,
  open,
  onOpenChange,
  server,
  onSaved,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  server?: McpServer;
  onSaved?: (server: McpServer) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        {open && (
          <ServerForm
            workspaceId={workspaceId}
            server={server}
            onCancel={() => onOpenChange(false)}
            onSaved={(saved) => {
              onOpenChange(false);
              onSaved?.(saved);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ServerForm({
  workspaceId,
  server,
  onCancel,
  onSaved,
}: {
  workspaceId: string;
  server?: McpServer;
  onCancel: () => void;
  onSaved: (server: McpServer) => void;
}) {
  const isEdit = Boolean(server);
  const create = useCreateServer(workspaceId);
  const update = useUpdateServer(workspaceId, server?.id ?? "");
  const mutation = isEdit ? update : create;

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaultsFor(server) });
  const headers = useFieldArray({ control: form.control, name: "headers" });
  const authMode = useWatch({ control: form.control, name: "auth_mode" });
  const headersMode = useWatch({ control: form.control, name: "headers_mode" });
  const url = useWatch({ control: form.control, name: "url" });
  const transport = useWatch({ control: form.control, name: "transport" });
  const caps = {
    cap_tools: useWatch({ control: form.control, name: "cap_tools" }),
    cap_resources: useWatch({ control: form.control, name: "cap_resources" }),
    cap_prompts: useWatch({ control: form.control, name: "cap_prompts" }),
  };
  const errors = form.formState.errors;

  const onSubmit = form.handleSubmit((values) => {
    mutation.mutate(toPayload(values, isEdit), {
      onSuccess: (saved) => {
        toast.success(isEdit ? "Server updated" : `“${saved.name}” registered`, {
          description: isEdit ? undefined : "Next: test the connection and discover its tools.",
        });
        onSaved(saved);
      },
      onError: (error) => {
        if (!isApiError(error)) return;
        if (error.code === "url_not_allowed") form.setError("url", { message: errorMessage(error) });
        if (error.code === "name_taken") form.setError("name", { message: errorMessage(error) });
        if (error.code === "header_not_allowed") {
          const message = error.detail || errorMessage(error);
          if (form.getValues("auth_mode") === "api_key") form.setError("api_key_header", { message });
          else form.setError("headers", { message });
        }
        for (const [loc, message] of Object.entries(fieldErrorMap(error))) {
          if (FIELD_MAP[loc]) form.setError(FIELD_MAP[loc], { message });
          else if (loc.startsWith("custom_headers")) form.setError("headers", { message });
        }
      },
    });
  });

  const handledCodes = ["url_not_allowed", "name_taken", "header_not_allowed"];
  const generalError =
    mutation.isError &&
    !(isApiError(mutation.error) && (handledCodes.includes(mutation.error.code) || mutation.error.errors.length > 0))
      ? errorMessage(mutation.error)
      : null;
  const insecure = url.trim().toLowerCase().startsWith("http://");

  return (
    <form noValidate onSubmit={onSubmit} className="space-y-5">
      <DialogHeader>
        <DialogTitle>{isEdit ? `Edit ${server?.name}` : "Register an MCP server"}</DialogTitle>
        <DialogDescription>
          Connect a remote MCP server over Streamable HTTP or SSE. Credentials are encrypted and only sent to this
          server.
        </DialogDescription>
      </DialogHeader>

      {generalError && (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm">
          {generalError}
        </p>
      )}

      <FieldGroup className="gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="srv-name">Name</FieldLabel>
            <Input id="srv-name" placeholder="Acme Tools" aria-invalid={Boolean(errors.name)} {...form.register("name")} />
            <FieldError errors={[errors.name]} />
          </Field>
          <Field data-invalid={Boolean(errors.transport)}>
            <FieldLabel htmlFor="srv-transport">Transport</FieldLabel>
            <Select
              value={transport}
              onValueChange={(v) => form.setValue("transport", v as Values["transport"], { shouldDirty: true })}
            >
              <SelectTrigger id="srv-transport" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="streamable_http">Streamable HTTP</SelectItem>
                <SelectItem value="sse">SSE (legacy)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>

        <Field data-invalid={Boolean(errors.url)}>
          <FieldLabel htmlFor="srv-url">Server URL</FieldLabel>
          <Input
            id="srv-url"
            type="url"
            inputMode="url"
            placeholder="https://mcp.example.com/mcp"
            className="font-mono text-[13px]"
            aria-invalid={Boolean(errors.url)}
            {...form.register("url")}
          />
          {insecure && !errors.url && (
            <FieldDescription className="text-warning">
              Plain http is rejected unless the operator enabled it for local development.
            </FieldDescription>
          )}
          <FieldError errors={[errors.url]} />
        </Field>

        <Field data-invalid={Boolean(errors.description)}>
          <FieldLabel htmlFor="srv-description">
            Description <span className="font-normal text-muted-foreground">(optional)</span>
          </FieldLabel>
          <Textarea id="srv-description" rows={2} aria-invalid={Boolean(errors.description)} {...form.register("description")} />
          <FieldError errors={[errors.description]} />
        </Field>

        <FieldSet className="gap-3 rounded-lg border p-3">
          <FieldLegend variant="label" className="mb-0">
            Authentication
          </FieldLegend>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="radiogroup" aria-label="Authentication method">
            {(
              [
                ...(isEdit ? [{ value: "keep", label: "Keep current" }] : []),
                { value: "none", label: "None" },
                { value: "bearer", label: "Bearer token" },
                { value: "api_key", label: "API key" },
              ] as { value: Values["auth_mode"]; label: string }[]
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={authMode === option.value}
                onClick={() => form.setValue("auth_mode", option.value, { shouldDirty: true })}
                className={cn(
                  "rounded-md border px-2 py-1.5 text-xs font-medium transition-colors",
                  authMode === option.value ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted",
                )}
              >
                {option.label}
              </button>
            ))}
            <button
              type="button"
              disabled
              title="OAuth for MCP servers is planned"
              className="cursor-not-allowed rounded-md border border-dashed px-2 py-1.5 text-xs text-muted-foreground"
            >
              OAuth · planned
            </button>
          </div>
          {isEdit && authMode === "keep" && (
            <p className="text-xs text-muted-foreground">
              {server?.has_credential
                ? `Using the stored ${server.auth_type === "api_key" ? "API key" : "token"} ${server.credential_hint ?? ""}. It's never shown again — choose another option to replace it.`
                : "No credential stored."}
            </p>
          )}
          {authMode === "bearer" && (
            <Field data-invalid={Boolean(errors.bearer_token)}>
              <FieldLabel htmlFor="srv-token">Bearer token</FieldLabel>
              <Input
                id="srv-token"
                type="password"
                autoComplete="off"
                className="font-mono"
                aria-invalid={Boolean(errors.bearer_token)}
                {...form.register("bearer_token")}
              />
              <FieldDescription>Sent as <code className="font-mono">Authorization: Bearer …</code></FieldDescription>
              <FieldError errors={[errors.bearer_token]} />
            </Field>
          )}
          {authMode === "api_key" && (
            <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
              <Field data-invalid={Boolean(errors.api_key_header)}>
                <FieldLabel htmlFor="srv-key-header">Header name</FieldLabel>
                <Input id="srv-key-header" className="font-mono" aria-invalid={Boolean(errors.api_key_header)} {...form.register("api_key_header")} />
                <FieldError errors={[errors.api_key_header]} />
              </Field>
              <Field data-invalid={Boolean(errors.api_key)}>
                <FieldLabel htmlFor="srv-key">API key</FieldLabel>
                <Input id="srv-key" type="password" autoComplete="off" className="font-mono" aria-invalid={Boolean(errors.api_key)} {...form.register("api_key")} />
                <FieldError errors={[errors.api_key]} />
              </Field>
            </div>
          )}
        </FieldSet>

        <FieldSet className="gap-3 rounded-lg border p-3">
          <div className="flex items-center justify-between gap-2">
            <FieldLegend variant="label" className="mb-0">
              Custom headers <span className="font-normal text-muted-foreground">(optional)</span>
            </FieldLegend>
            {isEdit && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">Replace stored headers</span>
                <Switch
                  size="sm"
                  checked={headersMode === "replace"}
                  onCheckedChange={(checked) => form.setValue("headers_mode", checked ? "replace" : "keep")}
                  aria-label="Replace stored custom headers"
                />
              </div>
            )}
          </div>
          {headersMode === "keep" ? (
            <p className="text-xs text-muted-foreground">
              {server && server.custom_header_names.length > 0
                ? `Keeping: ${server.custom_header_names.join(", ")} (values are encrypted and hidden).`
                : "No custom headers stored."}
            </p>
          ) : (
            <>
              {headers.fields.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  Add headers the server needs, like a team or tenant identifier. Values are encrypted.
                </p>
              )}
              {headers.fields.map((field, index) => (
                <div key={field.id} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
                  <div>
                    <Input
                      placeholder="X-Team"
                      className="font-mono text-[13px]"
                      aria-label={`Header ${index + 1} name`}
                      aria-invalid={Boolean(errors.headers?.[index]?.key)}
                      {...form.register(`headers.${index}.key`)}
                    />
                    <FieldError className="mt-1" errors={[errors.headers?.[index]?.key]} />
                  </div>
                  <Input
                    placeholder="value"
                    type="password"
                    autoComplete="off"
                    className="font-mono text-[13px]"
                    aria-label={`Header ${index + 1} value`}
                    {...form.register(`headers.${index}.value`)}
                  />
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove header ${index + 1}`} onClick={() => headers.remove(index)}>
                    <Trash2 />
                  </Button>
                </div>
              ))}
              <FieldError errors={[errors.headers?.root ?? (errors.headers as { message?: string } | undefined)]} />
              <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => headers.append({ key: "", value: "" })}>
                <Plus /> Add header
              </Button>
            </>
          )}
        </FieldSet>

        <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
          <Field data-invalid={Boolean(errors.timeout_seconds)}>
            <FieldLabel htmlFor="srv-timeout">Timeout (seconds)</FieldLabel>
            <Input
              id="srv-timeout"
              type="number"
              min={1}
              max={300}
              aria-invalid={Boolean(errors.timeout_seconds)}
              {...form.register("timeout_seconds", { valueAsNumber: true })}
            />
            <FieldError errors={[errors.timeout_seconds]} />
          </Field>
          <FieldSet className="gap-2">
            <FieldLegend variant="label" className="mb-0">
              Capabilities to use
            </FieldLegend>
            <div className="flex flex-wrap gap-4">
              {(["cap_tools", "cap_resources", "cap_prompts"] as const).map((key) => (
                <label key={key} className="flex items-center gap-2 text-sm">
                  <Switch
                    size="sm"
                    checked={caps[key]}
                    onCheckedChange={(checked) => form.setValue(key, checked, { shouldDirty: true })}
                  />
                  {key === "cap_tools" ? "Tools" : key === "cap_resources" ? "Resources" : "Prompts"}
                </label>
              ))}
            </div>
          </FieldSet>
        </div>

        <p className="flex items-start gap-2 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          Only remote servers are supported. Local (stdio) servers will connect through an optional desktop bridge in a
          future release — the server never runs commands from your configuration.
        </p>
      </FieldGroup>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending && <Spinner />}
          {isEdit ? "Save changes" : "Register server"}
        </Button>
      </DialogFooter>
    </form>
  );
}
