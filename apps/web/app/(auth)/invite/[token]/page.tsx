import type { Metadata } from "next";
import { Suspense } from "react";
import { AcceptInvitation } from "@/components/auth/accept-invitation";
import { AuthFallback } from "@/components/auth/auth-fallback";

export const metadata: Metadata = { title: "Workspace invitation", robots: { index: false } };

export default function InvitePage({ params }: PageProps<"/invite/[token]">) {
  return (
    <Suspense fallback={<AuthFallback />}>
      {params.then(({ token }) => (
        <AcceptInvitation token={token} />
      ))}
    </Suspense>
  );
}
