import type { Metadata } from "next";
import { Suspense } from "react";
import { VerifyEmail } from "@/components/auth/verify-email";
import { AuthFallback } from "@/components/auth/auth-fallback";

export const metadata: Metadata = { title: "Verify email", robots: { index: false } };

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<AuthFallback />}>
      <VerifyEmail />
    </Suspense>
  );
}
