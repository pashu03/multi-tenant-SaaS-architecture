"use client";

import { formatDateTime, relativeTime } from "@/lib/format";

export function RelativeTime({ value, className }: { value: string | null | undefined; className?: string }) {
  if (!value) return <span className={className}>—</span>;
  return (
    <time dateTime={value} title={formatDateTime(value)} className={className}>
      {relativeTime(value)}
    </time>
  );
}
