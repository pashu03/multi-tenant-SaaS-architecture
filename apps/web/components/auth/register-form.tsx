"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MailCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { fieldErrorMap, isApiError } from "@/lib/api/client";
import { authApi } from "@/lib/api/endpoints";
import { errorMessage, hasCode } from "@/lib/api/errors";
import { safeRedirect } from "@/lib/format";
import { passwordIssues } from "@/lib/password";
import { qk, useMeta } from "@/lib/queries";
import { AuthCard, FormAlert, PasswordInput, PasswordStrengthMeter } from "./auth-ui";
import { MockInboxNotice } from "./mock-inbox-notice";
import { OAuthButtons } from "./oauth-buttons";
import { ResendVerificationButton } from "./resend-verification";

const schema = z
  .object({
    full_name: z.string().trim().min(1, "Enter your name").max(120, "Use at most 120 characters"),
    email: z.email("Enter a valid email address"),
    password: z.string(),
  })
  .superRefine((values, ctx) => {
    const issues = passwordIssues(values.password, values.email);
    if (issues.length) ctx.addIssue({ code: "custom", path: ["password"], message: issues[0] });
  });
type Values = z.infer<typeof schema>;

export function RegisterForm() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const next = safeRedirect(params.get("next"));
  const { data: meta } = useMeta();
  const [sentTo, setSentTo] = useState<string | null>(null);

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { full_name: "", email: "", password: "" },
  });
  const password = useWatch({ control: form.control, name: "password" });

  const register = useMutation({
    mutationFn: authApi.register,
    onSuccess: (result, values) => {
      if (result.status === "authenticated") {
        queryClient.clear();
        queryClient.setQueryData(qk.me, result.user);
        router.replace(next);
      } else {
        setSentTo(values.email);
      }
    },
    onError: (error) => {
      if (!isApiError(error)) return;
      if (error.code === "weak_password") form.setError("password", { message: errorMessage(error) });
      if (error.code === "email_taken") form.setError("email", { message: errorMessage(error) });
      for (const [key, message] of Object.entries(fieldErrorMap(error))) {
        if (key === "email" || key === "password" || key === "full_name") form.setError(key, { message });
      }
    },
  });

  if (sentTo) {
    return (
      <AuthCard title="Check your inbox" description="One more step to secure your account.">
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-md border bg-muted/40 p-3 text-sm">
            <MailCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
            <p>
              We sent a verification link to <span className="font-medium">{sentTo}</span>. Open it to activate your
              account — the link expires after a while for your security.
            </p>
          </div>
          <MockInboxNotice />
          <ResendVerificationButton email={sentTo} />
          <p className="text-center text-sm text-muted-foreground">
            Already verified?{" "}
            <Link href="/login" className="font-medium text-foreground hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </AuthCard>
    );
  }

  const closed = meta?.features.registration_open === false;
  const errors = form.formState.errors;
  const generalError =
    register.isError && !hasCode(register.error, "weak_password") && !hasCode(register.error, "email_taken")
      ? errorMessage(register.error)
      : null;

  return (
    <AuthCard
      title="Create your OmniDesk account"
      description="Start with a free personal workspace."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-foreground hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      {closed ? (
        <FormAlert tone="info">New registrations are currently closed.</FormAlert>
      ) : (
        <>
          <OAuthButtons redirectTo={next} />
          <form noValidate onSubmit={form.handleSubmit((values) => register.mutate(values))}>
            <FieldGroup className="gap-4">
              {generalError && <FormAlert>{generalError}</FormAlert>}
              <Field data-invalid={Boolean(errors.full_name)}>
                <FieldLabel htmlFor="full_name">Full name</FieldLabel>
                <Input id="full_name" autoComplete="name" aria-invalid={Boolean(errors.full_name)} {...form.register("full_name")} />
                <FieldError errors={[errors.full_name]} />
              </Field>
              <Field data-invalid={Boolean(errors.email)}>
                <FieldLabel htmlFor="email">Work email</FieldLabel>
                <Input id="email" type="email" autoComplete="email" aria-invalid={Boolean(errors.email)} {...form.register("email")} />
                <FieldError errors={[errors.email]} />
              </Field>
              <Field data-invalid={Boolean(errors.password)}>
                <FieldLabel htmlFor="password">Password</FieldLabel>
                <PasswordInput id="password" autoComplete="new-password" aria-invalid={Boolean(errors.password)} {...form.register("password")} />
                <PasswordStrengthMeter password={password} />
                <FieldDescription>8+ characters with a mix of letters, numbers or symbols (e.g. * + ! @ #).</FieldDescription>
                <FieldError errors={[errors.password]} />
              </Field>
              <Button type="submit" className="w-full" disabled={register.isPending}>
                {register.isPending && <Spinner />}
                Create account
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                By creating an account you agree to use OmniDesk responsibly with services you&apos;re authorized to
                access.
              </p>
            </FieldGroup>
          </form>
        </>
      )}
    </AuthCard>
  );
}
