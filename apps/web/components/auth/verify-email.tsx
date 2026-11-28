"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, XCircle } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { authApi } from "@/lib/api/endpoints";
import { errorMessage } from "@/lib/api/errors";
import { qk } from "@/lib/queries";
import { AuthCard } from "./auth-ui";
import { ResendVerificationButton } from "./resend-verification";

export function VerifyEmail() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");

  // Modelled as a one-shot query so React Strict Mode / remounts never consume the single-use token twice.
  const verification = useQuery({
    queryKey: ["verify-email", token],
    queryFn: async () => {
      const result = await authApi.verifyEmail(token);
      queryClient.setQueryData(qk.me, result.user);
      return result;
    },
    enabled: Boolean(token),
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  if (token && verification.isPending) {
    return (
      <AuthCard title="Verifying your email" description="This only takes a moment.">
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner /> Checking your link…
        </div>
      </AuthCard>
    );
  }

  if (token && verification.isSuccess) {
    return (
      <AuthCard title="Email verified" description="Your account is active and you're signed in.">
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-sm">
            <CheckCircle2 className="size-5 text-success" aria-hidden />
            Thanks, {verification.data.user.full_name || verification.data.user.email}.
          </div>
          <Button asChild className="w-full">
            <Link href="/app">Continue to your workspace</Link>
          </Button>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title={token ? "This link didn't work" : "Verify your email"}
      description={
        token
          ? errorMessage(verification.error)
          : "Open the link from the verification email we sent you. Need a new one? Enter your email below."
      }
    >
      <FieldGroup className="gap-4">
        {token && (
          <div className="flex items-center gap-2 text-sm text-danger">
            <XCircle className="size-4" aria-hidden /> Verification failed
          </div>
        )}
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <ResendVerificationButton email={email.trim()} variant="default" />
        <p className="text-center text-sm text-muted-foreground">
          <Link href="/login" className="hover:text-foreground">
            Back to sign in
          </Link>
        </p>
      </FieldGroup>
    </AuthCard>
  );
}
