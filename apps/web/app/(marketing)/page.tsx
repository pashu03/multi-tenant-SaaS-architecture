import {
  ArrowRight,
  BookOpenCheck,
  Bot,
  Building2,
  CheckCircle2,
  Code2,
  Eye,
  FileClock,
  KeyRound,
  Layers,
  ListChecks,
  Network,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Workflow,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Pricing, PricingSkeleton } from "@/components/marketing/pricing";
import { ProductPreview } from "@/components/marketing/product-preview";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { siteConfig } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: `${siteConfig.name} — AI-powered personal operating system` },
  description: siteConfig.description,
  alternates: { canonical: "/" },
};

const MCP_STEPS = [
  {
    icon: Network,
    title: "Register a server",
    body: "Point OmniDesk at any remote MCP server (Streamable HTTP or SSE) with a bearer token or API key. URLs are checked against private, loopback and metadata addresses before any request is made.",
  },
  {
    icon: Search,
    title: "Discover tools",
    body: "Tools, resources and prompts are discovered dynamically and stored in a namespaced registry — nothing is hardcoded, and names from different servers never collide.",
  },
  {
    icon: ListChecks,
    title: "Review & set policy",
    body: "Every new tool starts disabled. Choose allow, require approval or deny per tool. If a server silently changes a tool's definition, it's disabled until you review the diff.",
  },
  {
    icon: UserCheck,
    title: "Run with approval",
    body: "Arguments are validated against the tool's schema, and consequential calls wait for a human approval. Results are treated as untrusted and every execution is logged.",
  },
];

const CAPABILITIES = [
  {
    icon: Network,
    title: "Universal MCP Gateway",
    body: "Connect your own MCP servers per workspace, with tenant-scoped credentials, health monitoring and execution logs.",
    status: "available" as const,
  },
  {
    icon: Building2,
    title: "Multi-tenant workspaces",
    body: "Personal and team workspaces with owner, admin, member and viewer roles, invitations and workspace switching.",
    status: "available" as const,
  },
  {
    icon: FileClock,
    title: "Audit trail",
    body: "An append-only activity log of sign-ins, membership changes, server registrations, tool policy changes and executions.",
    status: "available" as const,
  },
  {
    icon: Sparkles,
    title: "AI Command Center",
    body: "Ask in natural language; the assistant plans with the tools you've enabled and asks before doing anything consequential. Bring your own model provider.",
    status: "soon" as const,
  },
  {
    icon: Bot,
    title: "AI Agent Builder",
    body: "Bounded agents with their own instructions, tools, knowledge, step limits, cost limits and approval rules.",
    status: "soon" as const,
  },
  {
    icon: Workflow,
    title: "Workflow automation",
    body: "A visual node editor for triggers, MCP tool calls, AI steps, conditions and human approvals — with durable, idempotent execution.",
    status: "soon" as const,
  },
  {
    icon: BookOpenCheck,
    title: "Knowledge & universal search",
    body: "Search across connected apps and your own documents with permission-aware retrieval and source attribution.",
    status: "soon" as const,
  },
  {
    icon: Layers,
    title: "Native connectors",
    body: "First-party Gmail, Google Calendar and GitHub connectors, plus an extensible connector SDK for more.",
    status: "soon" as const,
  },
];

const SECURITY = [
  {
    icon: Layers,
    title: "Tenant isolation in the database",
    body: "Every workspace-scoped table is protected by PostgreSQL row-level security in addition to backend authorization checks.",
  },
  {
    icon: KeyRound,
    title: "Encrypted credentials",
    body: "MCP tokens, API keys and custom header values are encrypted with AES-256-GCM, bound to their workspace, and never returned to the browser.",
  },
  {
    icon: ShieldCheck,
    title: "SSRF-guarded gateway",
    body: "Outbound MCP connections are DNS-pinned and blocked from private networks, loopback, link-local and cloud-metadata endpoints.",
  },
  {
    icon: UserCheck,
    title: "Human approval for consequential calls",
    body: "Tools can require explicit approval from an owner or admin before they run. Policies are enforced deterministically by the backend — never by the AI.",
  },
  {
    icon: Eye,
    title: "Audit logs",
    body: "Security-relevant actions are recorded with actor, target and time, and are visible to workspace owners and admins.",
  },
  {
    icon: CheckCircle2,
    title: "Hardened sessions",
    body: "HttpOnly cookies, rotating refresh tokens with reuse detection, CSRF double-submit protection and rate-limited auth endpoints.",
  },
];

const USE_CASES = [
  {
    icon: Code2,
    title: "Developers",
    body: "Register your team's internal MCP servers, review exactly which tools are exposed, and run them with an audit trail — then let the upcoming assistant chain them for you.",
  },
  {
    icon: UserCheck,
    title: "Professionals & freelancers",
    body: "Keep each client in its own workspace with separate credentials and history, so nothing leaks between engagements.",
  },
  {
    icon: Building2,
    title: "Teams & businesses",
    body: "Give members access to approved tools while owners and admins control policies, approvals and membership from one place.",
  },
];

const FAQ = [
  {
    q: "What is MCP?",
    a: "The Model Context Protocol is an open protocol that lets AI applications discover and call tools, read resources and use prompts exposed by servers. OmniDesk acts as a secure gateway between your workspace and the MCP servers you choose to connect.",
  },
  {
    q: "What can I use today?",
    a: "Accounts and email verification, personal and team workspaces with roles and invitations, the integration catalog, the custom MCP server manager (registration, testing, tool discovery, per-tool policies, approvals and execution history) and the audit log. The AI assistant, agents, workflows and native connectors are on the roadmap and clearly marked in the app.",
  },
  {
    q: "Can I connect local (stdio) MCP servers?",
    a: "Not yet. For security, the server never executes user-supplied commands. Local servers will be supported through an optional desktop companion/bridge in a future release. Remote servers over Streamable HTTP or SSE work today.",
  },
  {
    q: "Who can see my credentials?",
    a: "Nobody through the product: credentials are write-only. They're encrypted at rest, scoped to your workspace, and only ever sent to the MCP server they belong to.",
  },
  {
    q: "Does the AI decide what it's allowed to do?",
    a: "No. Permissions, tool policies and approvals are enforced deterministically by the backend. The AI will only ever see and request tools that your workspace has enabled.",
  },
  {
    q: "Is billing live?",
    a: "Plans and limits are configurable and shown here, but paid checkout launches in a later phase. You can start on the Free plan now.",
  },
];

const INTEGRATIONS = [
  "Gmail",
  "Outlook",
  "Slack",
  "Microsoft Teams",
  "GitHub",
  "GitLab",
  "Jira",
  "Linear",
  "Google Calendar",
  "Google Drive",
  "Notion",
  "Asana",
  "PostgreSQL",
  "MongoDB",
  "Supabase",
  "Stripe",
  "HubSpot",
  "Salesforce",
  "Shopify",
  "Custom MCP",
];

export default function LandingPage() {
  return (
    <>
      {/* Hero */}
      <section className="relative overflow-hidden border-b">
        <div className="bg-grid pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />
        <div className="relative mx-auto max-w-6xl px-4 pt-16 pb-12 sm:px-6 sm:pt-24">
          <div className="mx-auto max-w-3xl text-center">
            <Link
              href="/#roadmap"
              className="inline-flex items-center gap-2 rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <span className="size-1.5 rounded-full bg-success" aria-hidden />
              Early access: the MCP Gateway is live
              <ArrowRight className="size-3" aria-hidden />
            </Link>
            <h1 className="mt-6 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
              Connect Anything. Control Everything.
              <span className="block text-muted-foreground">One Intelligent Workspace.</span>
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base text-pretty text-muted-foreground sm:text-lg">
              OmniDesk AI is a personal operating system for your digital work. Bring your own apps, APIs and MCP
              servers into one secure, multi-tenant workspace — with permissions, approvals and an audit trail you
              control.
            </p>
            <div className="mt-8 flex flex-col justify-center gap-2 sm:flex-row">
              <Button size="lg" asChild>
                <Link href="/register">
                  Get started free <ArrowRight />
                </Link>
              </Button>
              <Button size="lg" variant="outline" asChild>
                <Link href="/login">Sign in</Link>
              </Button>
            </div>
          </div>
          <div id="product" className="mx-auto mt-14 max-w-5xl scroll-mt-20">
            <ProductPreview />
          </div>
        </div>
      </section>

      {/* MCP explainer */}
      <section id="mcp" className="scroll-mt-16 border-b">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <SectionHeading
            eyebrow="MCP Gateway"
            title="Your MCP servers, behind a gateway you control"
            body="OmniDesk speaks the Model Context Protocol natively. Each workspace gets its own gateway with its own credentials, tool registry and policies."
          />
          <ol className="mt-12 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {MCP_STEPS.map((step, index) => (
              <li key={step.title} className="rounded-lg border bg-card p-5">
                <div className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <step.icon className="size-4" aria-hidden />
                  </span>
                  <span className="text-xs font-medium text-muted-foreground">Step {index + 1}</span>
                </div>
                <h3 className="mt-4 font-medium">{step.title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{step.body}</p>
              </li>
            ))}
          </ol>
          <div className="mt-6 grid items-center gap-3 rounded-lg border bg-muted/30 p-5 text-sm md:grid-cols-[1fr_auto_1.4fr_auto_1fr]">
            <FlowBox title="Your workspace" lines={["Members & roles", "Tool policies", "Approvals"]} />
            <FlowArrow />
            <FlowBox
              title="OmniDesk MCP Gateway"
              highlight
              lines={["SSRF guard + DNS pinning", "Encrypted credential store", "Schema validation · timeouts · rate limits", "Execution log"]}
            />
            <FlowArrow />
            <FlowBox title="Remote MCP servers" lines={["Streamable HTTP", "SSE (legacy)", "Your own or third-party"]} />
          </div>
        </div>
      </section>

      {/* Capabilities / roadmap */}
      <section id="roadmap" className="scroll-mt-16 border-b">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <SectionHeading
            eyebrow="Capabilities"
            title="Built in phases, shipped honestly"
            body="Here's what works today and what's coming next. In the app, unfinished modules are clearly marked — nothing is faked."
          />
          <div className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {CAPABILITIES.map((item) => (
              <div key={item.title} className="flex flex-col rounded-lg border bg-card p-5">
                <div className="flex items-center justify-between">
                  <item.icon className="size-5 text-primary" aria-hidden />
                  {item.status === "available" ? <Pill tone="success">Available</Pill> : <Pill tone="neutral">Coming soon</Pill>}
                </div>
                <h3 className="mt-4 font-medium">{item.title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Integrations */}
      <section className="border-b">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <SectionHeading
            eyebrow="Integrations"
            title="Designed to connect your whole stack"
            body="Anything that speaks MCP can be connected today. Native connectors are being added through an extensible connector registry — the in-app catalog shows each one's real availability."
          />
          <ul className="mt-10 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
            {INTEGRATIONS.map((name) => (
              <li key={name} className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5">
                <Monogram name={name} />
                <span className="truncate text-sm">{name}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-muted-foreground">
            Names shown for identification only; native connector availability varies and is listed in the catalog.
          </p>
        </div>
      </section>

      {/* Security */}
      <section id="security" className="scroll-mt-16 border-b">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <SectionHeading
            eyebrow="Security & privacy"
            title="Security is the foundation, not a feature"
            body="These protections are implemented in the platform today. The AI is never treated as a security boundary."
          />
          <div className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SECURITY.map((item) => (
              <div key={item.title} className="rounded-lg border bg-card p-5">
                <item.icon className="size-5 text-primary" aria-hidden />
                <h3 className="mt-4 font-medium">{item.title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Use cases */}
      <section className="border-b">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <SectionHeading eyebrow="Use cases" title="One workspace, many ways to work" />
          <div className="mt-12 grid gap-3 md:grid-cols-3">
            {USE_CASES.map((item) => (
              <div key={item.title} className="rounded-lg border bg-card p-5">
                <item.icon className="size-5 text-primary" aria-hidden />
                <h3 className="mt-4 font-medium">{item.title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="scroll-mt-16 border-b">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <SectionHeading
            eyebrow="Pricing"
            title="Start free, grow when you need to"
            body="Plans and limits are configured by the platform and shown live. Paid checkout opens in a later release."
          />
          <div className="mt-12">
            <Suspense fallback={<PricingSkeleton />}>
              <Pricing />
            </Suspense>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="scroll-mt-16 border-b">
        <div className="mx-auto max-w-3xl px-4 py-20 sm:px-6">
          <SectionHeading eyebrow="FAQ" title="Frequently asked questions" />
          <div className="mt-10 divide-y rounded-lg border">
            {FAQ.map((item) => (
              <details key={item.q} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
                  {item.q}
                  <span
                    aria-hidden
                    className="text-muted-foreground transition-transform group-open:rotate-45"
                  >
                    +
                  </span>
                </summary>
                <p className="mt-3 text-sm text-muted-foreground">{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section>
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="flex flex-col items-start justify-between gap-6 rounded-xl border bg-card p-8 md:flex-row md:items-center">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight">Bring your tools under control</h2>
              <p className="mt-2 text-muted-foreground">
                Create a workspace, register your first MCP server and review its tools in minutes.
              </p>
            </div>
            <div className="flex gap-2">
              <Button size="lg" asChild>
                <Link href="/register">Create free account</Link>
              </Button>
              <Button size="lg" variant="outline" asChild>
                <Link href="/login">Sign in</Link>
              </Button>
            </div>
          </div>
        </div>
      </section>

      <script
        type="application/ld+json"
        // Static, server-authored JSON-LD (no user input).
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            name: siteConfig.name,
            applicationCategory: "BusinessApplication",
            operatingSystem: "Web",
            description: siteConfig.description,
            url: siteConfig.url,
          }),
        }}
      />
    </>
  );
}

function SectionHeading({ eyebrow, title, body }: { eyebrow: string; title: string; body?: string }) {
  return (
    <div className="max-w-2xl">
      <p className="text-sm font-medium text-primary">{eyebrow}</p>
      <h2 className="mt-2 text-2xl font-semibold tracking-tight text-balance sm:text-3xl">{title}</h2>
      {body && <p className="mt-3 text-pretty text-muted-foreground">{body}</p>}
    </div>
  );
}

function FlowBox({ title, lines, highlight = false }: { title: string; lines: string[]; highlight?: boolean }) {
  return (
    <div className={highlight ? "rounded-lg border border-primary/40 bg-background p-4" : "rounded-lg border bg-background p-4"}>
      <p className="font-medium">{title}</p>
      <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

function FlowArrow() {
  return (
    <div className="flex justify-center text-muted-foreground" aria-hidden>
      <ArrowRight className="size-4 rotate-90 md:rotate-0" />
    </div>
  );
}

function Monogram({ name }: { name: string }) {
  const letters = name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted text-[11px] font-semibold text-muted-foreground"
    >
      {letters}
    </span>
  );
}
