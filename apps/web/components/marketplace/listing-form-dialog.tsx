"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { fieldErrorMap, isApiError } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import type {
  MarketplaceAuthType,
  MarketplaceCategory,
  MarketplaceListing,
  MarketplaceListingInput,
  McpTransport,
} from "@/lib/api/types";
import { useCreateListing, useUpdateListing } from "@/lib/marketplace-queries";
import { CATEGORY_LABELS } from "./verification-badge";

const AUTH_OPTIONS: { value: MarketplaceAuthType; label: string }[] = [
  { value: "none", label: "None (public)" },
  { value: "bearer", label: "Bearer token" },
  { value: "api_key", label: "API key header" },
  { value: "oauth", label: "OAuth (not installable yet)" },
];

interface FormState {
  slug: string;
  name: string;
  publisher: string;
  description: string;
  category: MarketplaceCategory;
  tags: string;
  url: string;
  transport: McpTransport;
  auth_type: MarketplaceAuthType;
  auth_header_name: string;
  auth_help: string;
  docs_url: string;
  published: boolean;
}

function initial(listing: MarketplaceListing | null): FormState {
  return {
    slug: listing?.slug ?? "",
    name: listing?.name ?? "",
    publisher: listing?.publisher ?? "",
    description: listing?.description ?? "",
    category: listing?.category ?? "developer",
    tags: listing?.tags.join(", ") ?? "",
    url: listing?.url ?? "",
    transport: listing?.transport ?? "streamable_http",
    auth_type: listing?.auth_type ?? "none",
    auth_header_name: listing?.auth_header_name ?? "",
    auth_help: listing?.auth_help ?? "",
    docs_url: listing?.docs_url ?? "",
    published: listing?.published ?? false,
  };
}

function toBody(f: FormState): MarketplaceListingInput {
  return {
    slug: f.slug.trim(),
    name: f.name.trim(),
    publisher: f.publisher.trim(),
    description: f.description.trim(),
    category: f.category,
    tags: f.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
    url: f.url.trim(),
    transport: f.transport,
    auth_type: f.auth_type,
    auth_header_name: f.auth_type === "api_key" ? f.auth_header_name.trim() || null : null,
    auth_help: f.auth_help.trim() || null,
    docs_url: f.docs_url.trim() || null,
    published: f.published,
  };
}

export function ListingFormDialog({
  listing,
  open,
  onOpenChange,
}: {
  listing: MarketplaceListing | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        {open && <ListingForm key={listing?.id ?? "new"} listing={listing} done={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ListingForm({ listing, done }: { listing: MarketplaceListing | null; done: () => void }) {
  const [form, setForm] = useState<FormState>(() => initial(listing));
  const create = useCreateListing();
  const update = useUpdateListing();
  const mutation = listing ? update : create;
  const error = mutation.error;
  const fields: Record<string, string> = isApiError(error) ? fieldErrorMap(error) : {};
  if (isApiError(error) && error.code === "url_not_allowed") fields.url ??= errorMessage(error);
  if (isApiError(error) && error.code === "slug_taken") fields.slug = "Another listing already uses this slug.";
  const mapped = new Set(Object.keys(fields));
  const general =
    error && !(isApiError(error) && ["url_not_allowed", "slug_taken"].includes(error.code)) && mapped.size === 0
      ? errorMessage(error)
      : null;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const text = (key: keyof FormState, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <Field data-invalid={Boolean(fields[key])}>
      <FieldLabel htmlFor={`listing-${key}`}>{label}</FieldLabel>
      <Input
        id={`listing-${key}`}
        value={form[key] as string}
        onChange={(e) => set(key, e.target.value as never)}
        aria-invalid={Boolean(fields[key])}
        {...props}
      />
      {fields[key] && <FieldError>{fields[key]}</FieldError>}
    </Field>
  );

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const body = toBody(form);
        const onSuccess = (saved: MarketplaceListing) => {
          toast.success(listing ? `${saved.name} saved` : `${saved.name} created`, {
            description: saved.published ? "Visible in the marketplace." : "Not published yet.",
          });
          done();
        };
        if (listing) update.mutate({ id: listing.id, body }, { onSuccess });
        else create.mutate(body, { onSuccess });
      }}
    >
      <DialogHeader>
        <DialogTitle>{listing ? `Edit ${listing.name}` : "New marketplace listing"}</DialogTitle>
        <DialogDescription>
          The URL is checked against the egress policy. Changing the URL, transport or authentication resets
          verification.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 sm:grid-cols-2">
        {text("name", "Name", { required: true, maxLength: 80 })}
        {text("slug", "Slug", { required: true, maxLength: 60, pattern: "[a-z0-9][a-z0-9-]*", placeholder: "deepwiki" })}
        {text("publisher", "Publisher", { required: true, maxLength: 80 })}
        <Field data-invalid={Boolean(fields.category)}>
          <FieldLabel htmlFor="listing-category">Category</FieldLabel>
          <Select value={form.category} onValueChange={(v) => set("category", v as MarketplaceCategory)}>
            <SelectTrigger id="listing-category" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(CATEGORY_LABELS) as MarketplaceCategory[]).map((c) => (
                <SelectItem key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {fields.category && <FieldError>{fields.category}</FieldError>}
        </Field>
      </div>

      <Field data-invalid={Boolean(fields.description)}>
        <FieldLabel htmlFor="listing-description">Description</FieldLabel>
        <Textarea
          id="listing-description"
          value={form.description}
          onChange={(e) => set("description", e.target.value)}
          rows={3}
          maxLength={500}
          required
          aria-invalid={Boolean(fields.description)}
        />
        {fields.description && <FieldError>{fields.description}</FieldError>}
      </Field>

      {text("url", "Server URL", { required: true, type: "url", placeholder: "https://mcp.example.com/mcp" })}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="listing-transport">Transport</FieldLabel>
          <Select value={form.transport} onValueChange={(v) => set("transport", v as McpTransport)}>
            <SelectTrigger id="listing-transport" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="streamable_http">Streamable HTTP</SelectItem>
              <SelectItem value="sse">SSE (legacy)</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="listing-auth">Authentication</FieldLabel>
          <Select value={form.auth_type} onValueChange={(v) => set("auth_type", v as MarketplaceAuthType)}>
            <SelectTrigger id="listing-auth" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {AUTH_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      {form.auth_type === "api_key" &&
        text("auth_header_name", "API key header name", { required: true, maxLength: 64, placeholder: "X-API-Key" })}

      {form.auth_type !== "none" && (
        <Field data-invalid={Boolean(fields.auth_help)}>
          <FieldLabel htmlFor="listing-auth_help">How to get credentials</FieldLabel>
          <Textarea
            id="listing-auth_help"
            value={form.auth_help}
            onChange={(e) => set("auth_help", e.target.value)}
            rows={2}
            maxLength={1000}
            aria-invalid={Boolean(fields.auth_help)}
          />
          <FieldDescription>Shown next to the token field when someone installs the server.</FieldDescription>
          {fields.auth_help && <FieldError>{fields.auth_help}</FieldError>}
        </Field>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {text("docs_url", "Docs URL (optional)", { type: "url", placeholder: "https://…" })}
        {text("tags", "Tags (comma-separated)", { placeholder: "docs, github" })}
      </div>

      <label className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
        <span>
          <span className="block font-medium">Published</span>
          <span className="text-muted-foreground">Show this listing to every workspace.</span>
        </span>
        <Switch checked={form.published} onCheckedChange={(v) => set("published", v)} aria-label="Published" />
      </label>

      {general && (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm">
          {general}
        </p>
      )}

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={done}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending && <Spinner />} {listing ? "Save" : "Create listing"}
        </Button>
      </DialogFooter>
    </form>
  );
}
