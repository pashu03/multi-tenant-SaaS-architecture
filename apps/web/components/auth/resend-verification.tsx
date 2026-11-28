"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { authApi } from "@/lib/api/endpoints";
import { errorMessage } from "@/lib/api/errors";

const COOLDOWN_SECONDS = 30;

/** Resend button with a cooldown to avoid hammering the rate-limited endpoint. */
export function ResendVerificationButton({ email, variant = "outline" }: { email: string; variant?: "outline" | "default" | "ghost" }) {
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (cooldownUntil === 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  const remaining = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));

  const resend = useMutation({
    mutationFn: () => authApi.resendVerification(email),
    onSuccess: () => {
      const start = Date.now();
      setNow(start);
      setCooldownUntil(start + COOLDOWN_SECONDS * 1000);
      toast.success("Verification email sent. Check your inbox.");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <Button
      type="button"
      variant={variant}
      className="w-full"
      disabled={resend.isPending || remaining > 0 || !email}
      onClick={() => resend.mutate()}
    >
      {resend.isPending && <Spinner />}
      {remaining > 0 ? `Resend available in ${remaining}s` : "Resend verification email"}
    </Button>
  );
}
