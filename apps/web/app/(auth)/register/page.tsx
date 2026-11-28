import type { Metadata } from "next";
import { Suspense } from "react";
import { RegisterForm } from "@/components/auth/register-form";
import { AuthFallback } from "@/components/auth/auth-fallback";

export const metadata: Metadata = { title: "Create account", alternates: { canonical: "/register" } };

export default function RegisterPage() {
  return (
    <Suspense fallback={<AuthFallback />}>
      <RegisterForm />
    </Suspense>
  );
}
