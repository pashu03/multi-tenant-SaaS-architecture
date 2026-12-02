"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { refreshSession } from "@/lib/api/client";
import { authApi } from "@/lib/api/endpoints";
import { errorMessage, hasCode } from "@/lib/api/errors";
import { safeRedirect } from "@/lib/format";
import { qk } from "@/lib/queries";
import { AuthCard, Divider, FormAlert, PasswordInput } from "./auth-ui";
import { OAUTH_ERRORS, OAuthButtons } from "./oauth-buttons";

const schema = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});
type Values = z.infer<typeof schema>;

/** ?error= codes from the SSO callback: show them on the SSO form, where the person can retry. */
const SSO_ERRORS = new Set([
  "sso_required",
  "sso_denied",
  "sso_not_configured",
  "invalid_token",
  "sso_domain_mismatch",
  "sso_subject_mismatch",
  "seat_limit",
  "token_exchange_failed",
  "provider_unreachable",
  "email_missing",
  "email_unverified",
  "url_not_allowed",
]);

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const next = safeRedirect(params.get("next"));
  const oauthError = params.get("error");
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [mode, setMode] = useState<"password" | "sso">(oauthError && SSO_ERRORS.has(oauthError) ? "sso" : "password");
  const [ssoEmail, setSsoEmail] = useState("");
  const [ssoRequired, setSsoRequired] = useState(oauthError === "sso_required");

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } });

  // Bounced here from a protected page? The refresh token (scoped to /api/v1/auth)
  // may still be valid even though the page request carried no session cookie —
  // try one silent refresh before asking for credentials.
  const bounced = params.has("next");
  useEffect(() => {
    if (!bounced) return;
    let cancelled = false;
    void refreshSession().then((ok) => {
      if (ok && !cancelled) router.replace(next);
    });
    return () => {
      cancelled = true;
    };
  }, [bounced, next, router]);

  const login = useMutation({
    mutationFn: authApi.login,
    onSuccess: ({ user }) => {
      queryClient.clear();
      queryClient.setQueryData(qk.me, user);
      router.replace(next);
    },
    onError: (error, values) => {
      setUnverifiedEmail(hasCode(error, "email_not_verified") ? values.email : null);
      if (hasCode(error, "sso_required")) {
        // The organization enforces SSO for this address: switch to the SSO form, prefilled.
        setSsoEmail(values.email);
        setSsoRequired(true);
        setMode("sso");
      }
    },
  });

  const resend = useMutation({
    mutationFn: (email: string) => authApi.resendVerification(email),
    onSuccess: () => toast.success("If the account exists, a new verification email is on its way."),
    onError: (error) => toast.error(errorMessage(error)),
  });

  if (mode === "sso") {
    return (
      <SsoForm
        email={ssoEmail}
        onEmailChange={setSsoEmail}
        required={ssoRequired}
        redirectTo={next}
        initialError={oauthError && oauthError !== "sso_required" ? oauthError : null}
        onBack={() => {
          setSsoRequired(false);
          setMode("password");
          login.reset();
        }}
      />
    );
  }

  return (
    <AuthCard
      title="Sign in to OmniDesk"
      description="Welcome back. Sign in to your workspace."
      footer={
        <>
          New to OmniDesk?{" "}
          <Link href={next !== "/app" ? `/register?next=${encodeURIComponent(next)}` : "/register"} className="font-medium text-foreground hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      {oauthError && !SSO_ERRORS.has(oauthError) && !login.isError && (
        <div className="mb-4">
          <FormAlert>{OAUTH_ERRORS[oauthError] ?? errorMessage(null, "We couldn't complete sign-in. Please try again.")}</FormAlert>
        </div>
      )}
      <OAuthButtons redirectTo={next} />
      <form noValidate onSubmit={form.handleSubmit((values) => login.mutate(values))}>
        <FieldGroup className="gap-4">
          {login.isError && (
            <FormAlert>
              {errorMessage(login.error)}
              {unverifiedEmail && (
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0 pl-1 align-baseline"
                  disabled={resend.isPending}
                  onClick={() => resend.mutate(unverifiedEmail)}
                >
                  Resend verification email
                </Button>
              )}
            </FormAlert>
          )}
          <Field data-invalid={Boolean(form.formState.errors.email)}>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              autoFocus
              aria-invalid={Boolean(form.formState.errors.email)}
              {...form.register("email")}
            />
            <FieldError errors={[form.formState.errors.email]} />
          </Field>
          <Field data-invalid={Boolean(form.formState.errors.password)}>
            <div className="flex items-center justify-between">
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Link href="/forgot-password" className="text-xs text-muted-foreground hover:text-foreground">
                Forgot password?
              </Link>
            </div>
            <PasswordInput
              id="password"
              autoComplete="current-password"
              aria-invalid={Boolean(form.formState.errors.password)}
              {...form.register("password")}
            />
            <FieldError errors={[form.formState.errors.password]} />
          </Field>
          <Button type="submit" className="w-full" disabled={login.isPending}>
            {login.isPending && <Spinner />}
            Sign in
          </Button>
        </FieldGroup>
      </form>
      <Divider label="or" />
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={() => {
          setSsoEmail(form.getValues("email"));
          setMode("sso");
        }}
      >
        <Building2 /> Sign in with SSO
      </Button>
    </AuthCard>
  );
}

/** Enterprise single sign-on: look up the email domain's identity provider and go there. */
function SsoForm({
  email,
  onEmailChange,
  required,
  redirectTo,
  initialError,
  onBack,
}: {
  email: string;
  onEmailChange: (value: string) => void;
  required: boolean;
  redirectTo: string;
  initialError: string | null;
  onBack: () => void;
}) {
  const [fieldError, setFieldError] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: (value: string) =>
      authApi.ssoStart({ email: value, ...(redirectTo !== "/app" ? { redirect_to: redirectTo } : {}) }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const submitError = start.isError
    ? hasCode(start.error, "sso_not_configured")
      ? "Single sign-on isn't set up for this email domain. Sign in with your password instead, or ask your administrator."
      : errorMessage(start.error)
    : null;

  return (
    <AuthCard
      title="Sign in with SSO"
      description="Use your work email. We'll send you to your organization's identity provider."
      footer={
        <Button type="button" variant="link" className="h-auto p-0 text-muted-foreground" onClick={onBack}>
          Back to other sign-in options
        </Button>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const value = email.trim();
          if (!z.email().safeParse(value).success) {
            setFieldError("Enter a valid email address");
            return;
          }
          setFieldError(null);
          start.mutate(value);
        }}
      >
        <FieldGroup className="gap-4">
          {required && !start.isError && (
            <FormAlert tone="info">Your organization requires single sign-on. Continue with SSO.</FormAlert>
          )}
          {initialError && !start.isError && (
            <FormAlert>{OAUTH_ERRORS[initialError] ?? "We couldn't complete single sign-on. Please try again."}</FormAlert>
          )}
          {submitError && <FormAlert>{submitError}</FormAlert>}
          <Field data-invalid={Boolean(fieldError)}>
            <FieldLabel htmlFor="sso-email">Work email</FieldLabel>
            <Input
              id="sso-email"
              type="email"
              autoComplete="email"
              autoFocus
              value={email}
              aria-invalid={Boolean(fieldError)}
              onChange={(event) => onEmailChange(event.target.value)}
            />
            {fieldError && <FieldError errors={[{ message: fieldError }]} />}
          </Field>
          <Button type="submit" className="w-full" disabled={start.isPending || start.isSuccess}>
            {(start.isPending || start.isSuccess) && <Spinner />}
            Continue with SSO
          </Button>
        </FieldGroup>
      </form>
    </AuthCard>
  );
}
