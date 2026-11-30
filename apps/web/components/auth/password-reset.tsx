"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, MailCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { authApi } from "@/lib/api/endpoints";
import { errorMessage, hasCode } from "@/lib/api/errors";
import { passwordIssues } from "@/lib/password";
import { AuthCard, FormAlert, PasswordInput, PasswordStrengthMeter } from "./auth-ui";
import { MockInboxNotice } from "./mock-inbox-notice";

const forgotSchema = z.object({ email: z.email("Enter a valid email address") });

export function ForgotPasswordForm() {
  const form = useForm<z.infer<typeof forgotSchema>>({ resolver: zodResolver(forgotSchema), defaultValues: { email: "" } });
  const request = useMutation({ mutationFn: (email: string) => authApi.forgotPassword(email) });

  if (request.isSuccess) {
    return (
      <AuthCard title="Check your inbox">
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-md border bg-muted/40 p-3 text-sm">
            <MailCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
            <p>
              If an account exists for <span className="font-medium">{request.variables}</span>, we&apos;ve sent a link
              to reset its password.
            </p>
          </div>
          <MockInboxNotice />
          <Button variant="outline" asChild className="w-full">
            <Link href="/login">Back to sign in</Link>
          </Button>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Reset your password"
      description="Enter your account email and we'll send you a reset link."
      footer={
        <Link href="/login" className="hover:text-foreground">
          Back to sign in
        </Link>
      }
    >
      <form noValidate onSubmit={form.handleSubmit(({ email }) => request.mutate(email))}>
        <FieldGroup className="gap-4">
          {request.isError && <FormAlert>{errorMessage(request.error)}</FormAlert>}
          <Field data-invalid={Boolean(form.formState.errors.email)}>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input id="email" type="email" autoComplete="email" autoFocus aria-invalid={Boolean(form.formState.errors.email)} {...form.register("email")} />
            <FieldError errors={[form.formState.errors.email]} />
          </Field>
          <Button type="submit" className="w-full" disabled={request.isPending}>
            {request.isPending && <Spinner />}
            Send reset link
          </Button>
        </FieldGroup>
      </form>
    </AuthCard>
  );
}

const resetSchema = z
  .object({ password: z.string(), confirm: z.string() })
  .superRefine((values, ctx) => {
    const issues = passwordIssues(values.password);
    if (issues.length) ctx.addIssue({ code: "custom", path: ["password"], message: issues[0] });
    if (values.password !== values.confirm) ctx.addIssue({ code: "custom", path: ["confirm"], message: "Passwords don't match" });
  });

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const form = useForm<z.infer<typeof resetSchema>>({
    resolver: zodResolver(resetSchema),
    defaultValues: { password: "", confirm: "" },
  });
  const password = useWatch({ control: form.control, name: "password" });
  const reset = useMutation({
    mutationFn: (newPassword: string) => authApi.resetPassword({ token, password: newPassword }),
    onError: (error) => {
      if (hasCode(error, "weak_password")) {
        form.setError("password", { message: errorMessage(error) });
      }
    },
  });

  if (!token) {
    return (
      <AuthCard title="Reset link missing" description="Open the link from your password reset email, or request a new one.">
        <Button asChild className="w-full">
          <Link href="/forgot-password">Request a new link</Link>
        </Button>
      </AuthCard>
    );
  }

  if (reset.isSuccess) {
    return (
      <AuthCard title="Password updated" description="For your security, all existing sessions were signed out.">
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-sm">
            <CheckCircle2 className="size-5 text-success" aria-hidden /> You can now sign in with your new password.
          </div>
          <Button asChild className="w-full">
            <Link href="/login">Sign in</Link>
          </Button>
        </div>
      </AuthCard>
    );
  }

  const errors = form.formState.errors;
  return (
    <AuthCard title="Choose a new password">
      <form noValidate onSubmit={form.handleSubmit(({ password: pw }) => reset.mutate(pw))}>
        <FieldGroup className="gap-4">
          {reset.isError && (
            <FormAlert>
              {errorMessage(reset.error)}{" "}
              {hasCode(reset.error, "invalid_token") && (
                <Link href="/forgot-password" className="font-medium underline">
                  Request a new link
                </Link>
              )}
            </FormAlert>
          )}
          <Field data-invalid={Boolean(errors.password)}>
            <FieldLabel htmlFor="password">New password</FieldLabel>
            <PasswordInput id="password" autoComplete="new-password" autoFocus aria-invalid={Boolean(errors.password)} {...form.register("password")} />
            <PasswordStrengthMeter password={password} />
            <FieldError errors={[errors.password]} />
          </Field>
          <Field data-invalid={Boolean(errors.confirm)}>
            <FieldLabel htmlFor="confirm">Confirm password</FieldLabel>
            <PasswordInput id="confirm" autoComplete="new-password" aria-invalid={Boolean(errors.confirm)} {...form.register("confirm")} />
            <FieldError errors={[errors.confirm]} />
          </Field>
          <Button type="submit" className="w-full" disabled={reset.isPending}>
            {reset.isPending && <Spinner />}
            Update password
          </Button>
        </FieldGroup>
      </form>
    </AuthCard>
  );
}
