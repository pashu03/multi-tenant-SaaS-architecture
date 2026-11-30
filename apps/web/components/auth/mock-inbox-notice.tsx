"use client";

import { FlaskConical } from "lucide-react";
import { useMeta } from "@/lib/queries";

/** Shown only when the server runs with EMAIL_MODE=mock: emails go to the local test inbox, not the real one. */
export function MockInboxNotice() {
  const { data: meta } = useMeta();
  if (meta?.features.email_delivery !== "mock") return null;
  const inbox = meta.features.mock_inbox_url ?? "http://localhost:8025";
  return (
    <div className="flex items-start gap-3 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <p>
        <span className="font-medium">Test mode:</span> emails aren&apos;t sent to real inboxes. Open the{" "}
        <a href={inbox} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
          local test inbox
        </a>{" "}
        to find this message.
      </p>
    </div>
  );
}
