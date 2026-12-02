import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminPanel } from "@/components/admin/admin-panel";
import { Spinner } from "@/components/ui/spinner";

export const metadata: Metadata = { title: "Admin panel", robots: { index: false, follow: false } };

export default function AdminRoute() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center">
          <Spinner />
        </div>
      }
    >
      <AdminPanel />
    </Suspense>
  );
}
