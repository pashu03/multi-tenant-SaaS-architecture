"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { fieldErrorMap, isApiError } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import type { User } from "@/lib/api/types";
import { useMe, useUpdateMe } from "@/lib/queries";
import { SettingsCard } from "./settings-card";

const schema = z.object({
  full_name: z.string().trim().min(1, "Enter your name").max(120, "Use at most 120 characters"),
  timezone: z.string().min(1),
  locale: z.string().min(2),
  avatar_url: z
    .string()
    .trim()
    .refine((v) => v === "" || /^https:\/\//i.test(v), "Use an https:// image URL"),
});
type Values = z.infer<typeof schema>;

const LOCALES = [
  { value: "en", label: "English" },
  { value: "en-GB", label: "English (UK)" },
  { value: "de", label: "Deutsch" },
  { value: "es", label: "Español" },
  { value: "fr", label: "Français" },
  { value: "hi", label: "हिन्दी" },
  { value: "ja", label: "日本語" },
  { value: "pt-BR", label: "Português (Brasil)" },
];

function timeZones(): string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return ["UTC"];
  }
}

export function ProfileSettings() {
  const me = useMe();
  if (me.isPending) return <Skeleton className="h-72 w-full" />;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  return <ProfileForm user={me.data} />;
}

function ProfileForm({ user }: { user: User }) {
  const update = useUpdateMe();
  const zones = useMemo(() => {
    const list = timeZones();
    return list.includes(user.timezone) ? list : [user.timezone, ...list];
  }, [user.timezone]);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      full_name: user.full_name,
      timezone: user.timezone || "UTC",
      locale: user.locale || "en",
      avatar_url: user.avatar_url ?? "",
    },
  });
  const timezone = useWatch({ control: form.control, name: "timezone" });
  const locale = useWatch({ control: form.control, name: "locale" });
  const errors = form.formState.errors;
  const localeOptions = LOCALES.some((l) => l.value === locale) ? LOCALES : [{ value: locale, label: locale }, ...LOCALES];

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit((values) =>
        update.mutate(
          { ...values, avatar_url: values.avatar_url || null },
          {
            onSuccess: (saved) => {
              toast.success("Profile saved");
              form.reset({
                full_name: saved.full_name,
                timezone: saved.timezone,
                locale: saved.locale,
                avatar_url: saved.avatar_url ?? "",
              });
            },
            onError: (error) => {
              if (isApiError(error)) {
                for (const [key, message] of Object.entries(fieldErrorMap(error))) {
                  if (key in values) form.setError(key as keyof Values, { message });
                }
              }
              toast.error(errorMessage(error));
            },
          },
        ),
      )}
    >
      <SettingsCard
        title="Profile"
        description="How you appear to teammates across workspaces."
        footer={
          <Button type="submit" disabled={update.isPending || !form.formState.isDirty}>
            {update.isPending && <Spinner />}
            Save profile
          </Button>
        }
      >
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel htmlFor="profile-email">Email</FieldLabel>
            <Input id="profile-email" value={user.email} disabled readOnly />
            <FieldDescription>
              {user.email_verified ? "Verified" : "Not verified yet"}
              {user.oauth_providers.length > 0 && ` · Linked: ${user.oauth_providers.join(", ")}`}
            </FieldDescription>
          </Field>
          <Field data-invalid={Boolean(errors.full_name)}>
            <FieldLabel htmlFor="profile-name">Full name</FieldLabel>
            <Input id="profile-name" autoComplete="name" aria-invalid={Boolean(errors.full_name)} {...form.register("full_name")} />
            <FieldError errors={[errors.full_name]} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="profile-tz">Time zone</FieldLabel>
              <Select value={timezone} onValueChange={(v) => form.setValue("timezone", v, { shouldDirty: true })}>
                <SelectTrigger id="profile-tz" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {zones.map((zone) => (
                    <SelectItem key={zone} value={zone}>
                      {zone.replaceAll("_", " ")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="profile-locale">Language</FieldLabel>
              <Select value={locale} onValueChange={(v) => form.setValue("locale", v, { shouldDirty: true })}>
                <SelectTrigger id="profile-locale" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {localeOptions.map((l) => (
                    <SelectItem key={l.value} value={l.value}>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>Interface translations are planned; this saves your preference.</FieldDescription>
            </Field>
          </div>
          <Field data-invalid={Boolean(errors.avatar_url)}>
            <FieldLabel htmlFor="profile-avatar">
              Avatar URL <span className="font-normal text-muted-foreground">(optional)</span>
            </FieldLabel>
            <Input id="profile-avatar" type="url" placeholder="https://…" aria-invalid={Boolean(errors.avatar_url)} {...form.register("avatar_url")} />
            <FieldError errors={[errors.avatar_url]} />
          </Field>
        </FieldGroup>
      </SettingsCard>
    </form>
  );
}
