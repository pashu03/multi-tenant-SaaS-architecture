"use client";

import { ErrorState } from "@/components/common/states";

export default function WorkspaceError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg py-12">
      <ErrorState error={error} onRetry={reset} title="This page hit an unexpected error" />
    </div>
  );
}
