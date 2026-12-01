"use client";

import { CheckCircle2, CircleDashed, KeyRound, XCircle } from "lucide-react";
import { RelativeTime } from "@/components/common/relative-time";
import { Pill } from "@/components/common/status";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type {
  MarketplaceAuthType,
  MarketplaceCategory,
  MarketplaceListing,
  MarketplaceVerificationStatus,
} from "@/lib/api/types";

export const CATEGORY_LABELS: Record<MarketplaceCategory, string> = {
  developer: "Developer",
  docs: "Docs",
  search: "Search",
  data: "Data",
  productivity: "Productivity",
  business: "Business",
  other: "Other",
};

export const AUTH_REQUIREMENT: Record<MarketplaceAuthType, string> = {
  none: "No account needed",
  bearer: "Needs a token",
  api_key: "Needs a token",
  oauth: "Needs sign-in (OAuth) — coming soon",
};

const STATUS: Record<
  MarketplaceVerificationStatus,
  { label: string; tone: "success" | "warning" | "danger" | "neutral"; icon: typeof CheckCircle2 }
> = {
  verified: { label: "Verified", tone: "success", icon: CheckCircle2 },
  auth_required: { label: "Needs token", tone: "warning", icon: KeyRound },
  failed: { label: "Unavailable", tone: "danger", icon: XCircle },
  unverified: { label: "Not checked yet", tone: "neutral", icon: CircleDashed },
};

export function verificationLabel(status: MarketplaceVerificationStatus) {
  return STATUS[status].label;
}

/** Badge with a popover showing what OmniDesk saw at the last live check. */
export function VerificationBadge({ listing }: { listing: MarketplaceListing }) {
  const v = listing.verification;
  const meta = STATUS[v.status];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="rounded-full focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          aria-label={`${meta.label} — show verification details for ${listing.name}`}
        >
          <Pill tone={meta.tone} icon={meta.icon}>
            {meta.label}
            {v.checked_at && v.status === "verified" && (
              <span className="font-normal opacity-80">
                {" · "}
                <RelativeTime value={v.checked_at} />
              </span>
            )}
          </Pill>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 text-sm" align="start">
        <VerificationDetails listing={listing} />
      </PopoverContent>
    </Popover>
  );
}

export function VerificationDetails({ listing }: { listing: MarketplaceListing }) {
  const v = listing.verification;
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="font-medium">{verificationLabel(v.status)}</p>
        <p className="text-xs text-muted-foreground">
          {v.status === "verified" && "OmniDesk connected to this server through its gateway and listed its tools."}
          {v.status === "auth_required" &&
            "The server is live and asked for credentials, so you'll need a token to use it."}
          {v.status === "failed" && "OmniDesk couldn't connect to this server at the last check."}
          {v.status === "unverified" && "OmniDesk hasn't checked this server yet."}
        </p>
        <p className="text-xs text-muted-foreground">
          {v.checked_at ? (
            <>
              Last checked <RelativeTime value={v.checked_at} />
            </>
          ) : (
            "Never checked"
          )}
        </p>
      </div>
      {(v.protocol_version || v.server_info) && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          {v.server_info?.name && (
            <>
              <dt className="text-muted-foreground">Server</dt>
              <dd className="truncate">
                {String(v.server_info.name)}
                {v.server_info.version ? ` ${String(v.server_info.version)}` : ""}
              </dd>
            </>
          )}
          {v.protocol_version && (
            <>
              <dt className="text-muted-foreground">Protocol</dt>
              <dd className="font-mono">{v.protocol_version}</dd>
            </>
          )}
        </dl>
      )}
      {v.error && <p className="rounded-md border border-danger/25 bg-danger/5 p-2 text-xs break-words">{v.error}</p>}
      {v.tools.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium">
            {v.tools.length} tool{v.tools.length === 1 ? "" : "s"} found
          </p>
          <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
            {v.tools.map((tool) => (
              <li key={tool.name} className="text-xs">
                <span className="font-mono break-all">{tool.name}</span>
                {tool.description && (
                  <span className="mt-0.5 line-clamp-2 block text-muted-foreground">{tool.description}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
