"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { Monitor } from "lucide-react";
import { useMemo } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { PasswordInput, PasswordStrengthMeter } from "@/components/auth/auth-ui";
import { RelativeTime } from "@/components/common/relative-time";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { meApi } from "@/lib/api/endpoints";
import { errorMessage, hasCode } from "@/lib/api/errors";
import type { User } from "@/lib/api/types";
import { passwordIssues } from "@/lib/password";
import { useMe, useRevokeSession, useSessions } from "@/lib/queries";
import { SettingsCard } from "./settings-card";

export function SecuritySettings() {
  const me = useMe();
  return (
    <div className="space-y-6">
      {me.data && <ChangePassword user={me.data} />}
      <Sessions />
    </div>
  );
}

type PasswordValues = { current_password: string; new_password: string; confirm: string };

function ChangePassword({ user }: { user: User }) {
  const schema = useMemo(
    () =>
      z
        .object({ current_password: z.string(), new_password: z.string(), confirm: z.string() })
        .superRefine((v, ctx) => {
          if (user.has_password && !v.current_password) {
            ctx.addIssue({ code: "custom", path: ["current_password"], message: "Enter your current password" });
          }
          const issues = passwordIssues(v.new_password, user.email);
          if (issues.length) ctx.addIssue({ code: "custom", path: ["new_password"], message: issues[0] });
          if (v.new_password !== v.confirm) ctx.addIssue({ code: "custom", path: ["confirm"], message: "Passwords don't match" });
        }),
    [user.has_password, user.email],
  );
  const form = useForm<PasswordValues>({
    resolver: zodResolver(schema),
    defaultValues: { current_password: "", new_password: "", confirm: "" },
  });
  const newPassword = useWatch({ control: form.control, name: "new_password" });
  const change = useMutation({
    mutationFn: (values: PasswordValues) =>
      meApi.changePassword({
        current_password: user.has_password ? values.current_password : undefined,
        new_password: values.new_password,
      }),
    onSuccess: () => {
      toast.success("Password updated. Your other sessions were signed out.");
      form.reset();
    },
    onError: (error) => {
      if (hasCode(error, "invalid_credentials")) form.setError("current_password", { message: "That password is incorrect" });
      else if (hasCode(error, "weak_password")) form.setError("new_password", { message: errorMessage(error) });
      else toast.error(errorMessage(error));
    },
  });
  const errors = form.formState.errors;

  return (
    <form noValidate onSubmit={form.handleSubmit((values) => change.mutate(values))}>
      <SettingsCard
        title={user.has_password ? "Change password" : "Set a password"}
        description={
          user.has_password
            ? "Changing your password signs you out everywhere else."
            : "You sign in with a social provider. Add a password to also sign in with your email."
        }
        footer={
          <Button type="submit" disabled={change.isPending}>
            {change.isPending && <Spinner />}
            {user.has_password ? "Update password" : "Set password"}
          </Button>
        }
      >
        <FieldGroup className="gap-4">
          <input type="text" autoComplete="username" value={user.email} readOnly hidden />
          {user.has_password && (
            <Field data-invalid={Boolean(errors.current_password)}>
              <FieldLabel htmlFor="pw-current">Current password</FieldLabel>
              <PasswordInput
                id="pw-current"
                autoComplete="current-password"
                aria-invalid={Boolean(errors.current_password)}
                {...form.register("current_password")}
              />
              <FieldError errors={[errors.current_password]} />
            </Field>
          )}
          <Field data-invalid={Boolean(errors.new_password)}>
            <FieldLabel htmlFor="pw-new">New password</FieldLabel>
            <PasswordInput id="pw-new" autoComplete="new-password" aria-invalid={Boolean(errors.new_password)} {...form.register("new_password")} />
            <PasswordStrengthMeter password={newPassword} />
            <FieldError errors={[errors.new_password]} />
          </Field>
          <Field data-invalid={Boolean(errors.confirm)}>
            <FieldLabel htmlFor="pw-confirm">Confirm new password</FieldLabel>
            <PasswordInput id="pw-confirm" autoComplete="new-password" aria-invalid={Boolean(errors.confirm)} {...form.register("confirm")} />
            <FieldError errors={[errors.confirm]} />
          </Field>
        </FieldGroup>
      </SettingsCard>
    </form>
  );
}

function Sessions() {
  const sessions = useSessions();
  const revoke = useRevokeSession();
  return (
    <SettingsCard title="Active sessions" description="Devices currently signed in to your account. Revoke any you don't recognize.">
      {sessions.isPending ? (
        <TableSkeleton rows={2} columns={3} />
      ) : sessions.isError ? (
        <ErrorState compact error={sessions.error} onRetry={() => sessions.refetch()} />
      ) : sessions.data.length === 0 ? (
        <EmptyState title="No active sessions" />
      ) : (
        <ul className="divide-y rounded-md border">
          {sessions.data.map((session) => (
            <li key={session.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <Monitor className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{session.user_agent ?? "Unknown device"}</p>
                <p className="text-xs text-muted-foreground">
                  {session.ip_address ?? "Unknown IP"} · signed in <RelativeTime value={session.created_at} />
                  {session.last_used_at && (
                    <>
                      {" "}
                      · active <RelativeTime value={session.last_used_at} />
                    </>
                  )}
                </p>
              </div>
              {session.current ? (
                <Pill tone="success">This device</Pill>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={revoke.isPending}
                  onClick={() =>
                    revoke.mutate(session.id, {
                      onSuccess: () => toast.success("Session revoked"),
                      onError: (error) => toast.error(errorMessage(error)),
                    })
                  }
                >
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
