"use client";

import { BookOpen, ExternalLink, KeyRound, Server, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { PageHeader, Section } from "@/components/common/page-header";
import { ShortcutKbd } from "@/components/common/shortcut";
import { useMeta } from "@/lib/queries";
import { siteConfig } from "@/lib/site";

const GUIDES = [
  {
    icon: Server,
    title: "Connect your first MCP server",
    steps: [
      "Open Custom MCP Servers and choose Add MCP server.",
      "Enter the server's https URL, transport and credentials.",
      "Use Test connection, then Discover tools.",
      "Review each tool, set its policy and enable the ones you trust.",
    ],
    href: "mcp-servers",
  },
  {
    icon: ShieldCheck,
    title: "Tool policies & approvals",
    steps: [
      "Allow — runs immediately for members with execute permission.",
      "Require approval — waits until an owner or admin approves it.",
      "Deny — can never run.",
      "If a server changes a tool's definition, the tool is disabled until reviewed.",
    ],
    href: "executions",
  },
  {
    icon: Users,
    title: "Invite your team",
    steps: [
      "Create a team workspace from the workspace switcher.",
      "Open Team Workspace and invite people by email with a role.",
      "Owners and admins manage members, servers and approvals.",
    ],
    href: "team",
  },
  {
    icon: KeyRound,
    title: "Credentials & privacy",
    steps: [
      "Credentials are write-only: they're encrypted and never shown again.",
      "Each workspace's data is isolated from every other workspace.",
      "Export or delete your data from Settings → Data & privacy.",
    ],
    href: "settings?tab=privacy",
  },
];

export function HelpPage() {
  const { workspaceId } = useWorkspaceContext();
  const meta = useMeta();
  return (
    <div className="space-y-8">
      <PageHeader title="Help & Documentation" description="Short guides for what's available today, plus the API reference." />
      <div className="grid gap-3 md:grid-cols-2">
        {GUIDES.map((guide) => (
          <div key={guide.title} className="rounded-lg border bg-card p-5">
            <div className="flex items-center gap-2">
              <guide.icon className="size-4 text-primary" aria-hidden />
              <h2 className="font-medium">{guide.title}</h2>
            </div>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
              {guide.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <Link href={`/w/${workspaceId}/${guide.href}`} className="mt-3 inline-block text-xs font-medium text-primary hover:underline">
              Open
            </Link>
          </div>
        ))}
      </div>
      <Section title="Reference">
        <div className="grid gap-3 md:grid-cols-2">
          <a
            href={siteConfig.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 rounded-lg border p-4 text-sm hover:bg-muted/40"
          >
            <BookOpen className="size-4 text-muted-foreground" aria-hidden />
            <span className="flex-1">
              <span className="block font-medium">API reference</span>
              <span className="text-muted-foreground">Interactive OpenAPI documentation served by the backend</span>
            </span>
            <ExternalLink className="size-4 text-muted-foreground" aria-hidden />
          </a>
          <div className="flex items-center gap-3 rounded-lg border p-4 text-sm">
            <ShortcutKbd />
            <span>
              <span className="block font-medium">Command palette</span>
              <span className="text-muted-foreground">Jump to any page, workspace or action</span>
            </span>
          </div>
        </div>
        {meta.data && (
          <p className="text-xs text-muted-foreground">
            {meta.data.name} {meta.data.version} · {meta.data.environment}
          </p>
        )}
      </Section>
    </div>
  );
}
