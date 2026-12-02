"use client";

import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface DailyPoint {
  date: string;
  value: number;
  /** Optional failed subset of `value`, drawn on top in the danger colour. */
  failed?: number;
}

const HEIGHT = 120;

function shortDate(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

/**
 * Lightweight bar chart in inline SVG: one bar per day, failures stacked on top in red.
 * Scales to its container width (no horizontal scroll at 360px).
 */
export function DailyChart({
  title,
  points,
  valueLabel,
  failedLabel,
  className,
}: {
  title: string;
  points: DailyPoint[];
  valueLabel: string;
  failedLabel?: string;
  className?: string;
}) {
  const total = points.reduce((sum, p) => sum + p.value, 0);
  const failed = points.reduce((sum, p) => sum + (p.failed ?? 0), 0);
  const max = Math.max(1, ...points.map((p) => p.value));
  const n = Math.max(1, points.length);
  const slot = 100 / n;
  const gap = n > 40 ? 0.15 : 0.25;
  const summary = `${title}: ${formatNumber(total)} ${valueLabel}${failedLabel ? `, ${formatNumber(failed)} ${failedLabel}` : ""} over ${points.length} days`;

  return (
    <figure className={cn("min-w-0 rounded-lg border bg-card p-4", className)}>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-medium">{title}</span>
        <span className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <span aria-hidden className="size-2 rounded-sm bg-primary" />
            {formatNumber(total)} {valueLabel}
          </span>
          {failedLabel && (
            <span className="flex items-center gap-1">
              <span aria-hidden className="size-2 rounded-sm bg-danger" />
              {formatNumber(failed)} {failedLabel}
            </span>
          )}
        </span>
      </figcaption>
      <svg
        role="img"
        aria-label={summary}
        viewBox={`0 0 100 ${HEIGHT}`}
        preserveAspectRatio="none"
        className="mt-3 block h-28 w-full overflow-visible"
      >
        <line x1="0" x2="100" y1={HEIGHT} y2={HEIGHT} className="stroke-border" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {points.map((p, i) => {
          const h = (p.value / max) * (HEIGHT - 4);
          const fh = ((p.failed ?? 0) / max) * (HEIGHT - 4);
          const x = i * slot + (slot * gap) / 2;
          const w = slot * (1 - gap);
          return (
            <g key={p.date}>
              <title>
                {`${shortDate(p.date)}: ${formatNumber(p.value)} ${valueLabel}${
                  failedLabel ? `, ${formatNumber(p.failed ?? 0)} ${failedLabel}` : ""
                }`}
              </title>
              {/* Invisible full-height hit area so tiny bars still show their tooltip. */}
              <rect x={i * slot} y={0} width={slot} height={HEIGHT} fill="transparent" />
              {p.value > 0 && (
                <rect x={x} y={HEIGHT - h} width={w} height={Math.max(h, 0.5)} rx="0.4" className="fill-primary/80" />
              )}
              {fh > 0 && <rect x={x} y={HEIGHT - fh} width={w} height={fh} rx="0.4" className="fill-danger" />}
            </g>
          );
        })}
      </svg>
      {points.length > 0 && (
        <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground tabular-nums" aria-hidden>
          <span>{shortDate(points[0].date)}</span>
          <span>{shortDate(points[points.length - 1].date)}</span>
        </div>
      )}
    </figure>
  );
}
