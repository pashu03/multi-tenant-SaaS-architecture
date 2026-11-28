"use client";

import { ArrowRight, CircleDashed } from "lucide-react";
import Link from "next/link";
import { notFound, useParams } from "next/navigation";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { moduleBySegment, PLANNED_SEGMENTS } from "@/lib/nav";
import { useMeta } from "@/lib/queries";

/** Honest placeholder for modules on the roadmap — explains what's coming instead of faking it. */
export function PlannedModulePage() {
  const params = useParams<{ workspaceId: string; module: string }>();
  const meta = useMeta();
  if (!PLANNED_SEGMENTS.has(params.module)) notFound();
  const planned = moduleBySegment(params.module);
  if (!planned) notFound();
  const phase = meta.data?.modules.find((m) => m.key === planned.key)?.phase ?? planned.phase;

  return (
    <div className="mx-auto max-w-2xl space-y-6 py-6">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-md border bg-muted">
            <planned.icon className="size-4 text-muted-foreground" aria-hidden />
          </span>
          <Pill tone="neutral" icon={CircleDashed}>
            Planned · Phase {phase}
          </Pill>
        </div>
        <h1 className="text-xl font-semibold tracking-tight">{planned.label}</h1>
        <p className="text-muted-foreground">{planned.summary}</p>
      </div>
      {planned.planned && (
        <div className="rounded-lg border bg-card p-5">
          <h2 className="text-sm font-medium">What this module will do</h2>
          <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
            {planned.planned.map((item) => (
              <li key={item} className="flex gap-2">
                <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/60" />
                {item}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">
        This module isn&apos;t built yet, so there&apos;s nothing here to configure — we don&apos;t show placeholder data. In the
        meantime you can connect tools through the MCP gateway.
        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" asChild>
            <Link href={`/w/${params.workspaceId}/mcp-servers`}>
              Custom MCP servers <ArrowRight />
            </Link>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link href={`/w/${params.workspaceId}`}>Back to overview</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
