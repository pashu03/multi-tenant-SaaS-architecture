"use client";

import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { authApi } from "@/lib/api/endpoints";
import { errorMessage } from "@/lib/api/errors";

export function ResendVerificationButtonInline({ email }: { email: string }) {
  const resend = useMutation({
    mutationFn: () => authApi.resendVerification(email),
    onSuccess: () => toast.success("Verification email sent. Check your inbox."),
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <Button size="xs" variant="outline" disabled={resend.isPending || resend.isSuccess} onClick={() => resend.mutate()}>
      {resend.isSuccess ? "Email sent" : "Resend email"}
    </Button>
  );
}
