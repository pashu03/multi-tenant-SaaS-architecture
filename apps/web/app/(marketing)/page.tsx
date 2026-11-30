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
import { HeroScene } from "@/components/marketing/hero-scene";
import { LandingMotion } from "@/components/marketing/landing-motion";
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

// Real, implemented platform properties (see docs/SECURITY.md) — not marketing numbers.
const HERO_FACTS = [
  { icon: Layers, label: "Row-level tenant isolation" },
  { icon: KeyRound, label: "AES-256-GCM encrypted credentials" },
  { icon: UserCheck, label: "Human approval for risky tools" },
];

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
    <LandingMotion>
      {/* Hero */}
      <section className="relative overflow-hidden border-b">
        <div className="bg-grid pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            data-blob
            className="absolute -top-40 left-1/2 size-[36rem] -translate-x-[85%] rounded-full bg-brand/20 blur-3xl"
          />
          <div
            data-blob
            className="absolute -top-24 left-1/2 size-[30rem] translate-x-[5%] rounded-full bg-chart-2/20 blur-3xl"
          />
        </div>
        <HeroScene className="pointer-events-none absolute inset-x-0 top-0 h-[48rem] [mask-image:radial-gradient(ellipse_at_center,black_50%,transparent_85%)]" />
        <div className="relative mx-auto max-w-6xl px-4 pt-16 pb-12 sm:px-6 sm:pt-28">
          <div className="relative isolate mx-auto max-w-4xl text-center">
            {/* Soft halo so the 3D scene glows around the headline instead of through it. */}
            <div
              aria-hidden
              className="absolute inset-x-0 top-24 -z-10 mx-auto h-[18rem] max-w-2xl rounded-full bg-background/45 blur-3xl"
            />
            <Link
              data-hero-item="badge"
              href="/#roadmap"
              className="group inline-flex items-center gap-2 rounded-full border border-transparent py-1 pr-3 pl-1 text-xs font-medium text-muted-foreground shadow-sm transition-colors [background:linear-gradient(var(--background),var(--background))_padding-box,linear-gradient(90deg,color-mix(in_oklch,var(--brand)_60%,transparent),color-mix(in_oklch,var(--chart-2)_60%,transparent))_border-box] hover:text-foreground"
            >
              <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold tracking-wide text-primary-foreground uppercase">
                New
              </span>
              <span className="relative flex size-1.5" aria-hidden>
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-75" />
                <span className="relative inline-flex size-1.5 rounded-full bg-success" />
              </span>
              The MCP Gateway is live in early access
              <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </Link>
            <h1 className="mt-7 text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.04em] text-balance sm:text-6xl lg:text-7xl">
              <span className="sr-only">Connect Anything. Control Everything. One Intelligent Workspace.</span>
              <span aria-hidden className="block">
                <SplitWords text="Connect Anything." className="text-gradient-ink" />{" "}
                <SplitWords text="Control Everything." className="text-gradient-ink" />
              </span>
              <span aria-hidden className="relative mt-1 inline-block overflow-hidden px-1 pb-[0.2em] align-bottom">
                <span data-hero-line className="text-gradient-brand inline-block">
                  One Intelligent Workspace.
                </span>
                <svg
                  data-hero-underline
                  viewBox="0 0 400 12"
                  preserveAspectRatio="none"
                  className="absolute inset-x-[6%] bottom-0 h-[0.18em] w-[88%] overflow-visible"
                >
                  <defs>
                    <linearGradient id="hero-underline" x1="0" x2="1" y1="0" y2="0">
                      <stop offset="0%" stopColor="var(--brand)" stopOpacity="0" />
                      <stop offset="20%" stopColor="var(--brand)" />
                      <stop offset="80%" stopColor="var(--chart-2)" />
                      <stop offset="100%" stopColor="var(--chart-2)" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M2 9 C 90 2, 180 2, 260 6 S 370 10, 398 4"
                    pathLength={1}
                    fill="none"
                    stroke="url(#hero-underline)"
                    strokeWidth={3}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              </span>
            </h1>
            <p
              data-hero-item="copy"
              className="mx-auto mt-7 max-w-2xl text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg"
            >
              A personal operating system for your digital work. Bring your own{" "}
              <strong className="font-medium text-foreground">apps, APIs and MCP servers</strong> into one secure,
              multi-tenant workspace — with{" "}
              <strong className="font-medium text-foreground">permissions, approvals and an audit trail</strong> you
              control.
            </p>
            <div data-hero-item="cta" className="mt-8 flex flex-col justify-center gap-2 sm:flex-row">
              <Button size="lg" asChild className="group shadow-lg shadow-brand/25">
                <Link href="/register">
                  Get started free <ArrowRight className="transition-transform group-hover:translate-x-0.5" />
                </Link>
              </Button>
              <Button size="lg" variant="outline" asChild className="bg-background/70 backdrop-blur">
                <Link href="/login">Sign in</Link>
              </Button>
            </div>
            <ul
              data-hero-item="meta"
              className="mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground"
            >
              {HERO_FACTS.map((fact) => (
                <li key={fact.label} className="flex items-center gap-1.5">
                  <fact.icon className="size-3.5 text-primary" aria-hidden />
                  {fact.label}
                </li>
              ))}
            </ul>
          </div>
          <div id="product" className="mx-auto mt-16 max-w-5xl scroll-mt-20 [perspective:1400px]">
            <div data-tilt>
              <div data-hero-item="preview" className="relative">
                <div
                  aria-hidden
                  className="absolute -inset-px -z-10 rounded-xl bg-gradient-to-b from-brand/40 via-brand/10 to-transparent blur-xl"
                />
                <ProductPreview />
              </div>
            </div>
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
          <ol data-stagger className="mt-12 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {MCP_STEPS.map((step, index) => (
              <li key={step.title} data-spotlight className="rounded-lg border bg-card p-5">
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
          <div
            data-reveal
            className="mt-6 grid items-center gap-3 rounded-lg border bg-muted/30 p-5 text-sm md:grid-cols-[1fr_5rem_1.4fr_5rem_1fr]"
          >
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
          <div data-stagger className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {CAPABILITIES.map((item) => (
              <div key={item.title} data-spotlight className="flex flex-col rounded-lg border bg-card p-5">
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
          <div data-reveal className="marquee mt-10 space-y-3 overflow-hidden">
            <IntegrationRow names={INTEGRATIONS.slice(0, 10)} />
            <IntegrationRow names={INTEGRATIONS.slice(10)} reverse />
          </div>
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
          <div data-stagger className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SECURITY.map((item) => (
              <div key={item.title} data-spotlight className="rounded-lg border bg-card p-5">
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
          <div data-stagger className="mt-12 grid gap-3 md:grid-cols-3">
            {USE_CASES.map((item) => (
              <div key={item.title} data-spotlight className="rounded-lg border bg-card p-5">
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
          <div data-reveal className="mt-12">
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
          <div data-reveal className="mt-10 divide-y rounded-lg border">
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
          <div
            data-reveal
            className="relative isolate flex flex-col items-start justify-between gap-6 overflow-hidden rounded-xl border bg-card p-8 md:flex-row md:items-center"
          >
            <div
              aria-hidden
              className="pointer-events-none absolute -top-24 -right-24 -z-10 size-72 rounded-full bg-brand/20 blur-3xl"
            />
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
    </LandingMotion>
  );
}

function SectionHeading({ eyebrow, title, body }: { eyebrow: string; title: string; body?: string }) {
  return (
    <div data-reveal className="max-w-2xl">
      <p className="text-sm font-medium text-primary">{eyebrow}</p>
      <h2 className="mt-2 text-2xl font-semibold tracking-tight text-balance sm:text-3xl">{title}</h2>
      {body && <p className="mt-3 text-pretty text-muted-foreground">{body}</p>}
    </div>
  );
}

function FlowBox({ title, lines, highlight = false }: { title: string; lines: string[]; highlight?: boolean }) {
  return (
    <div
      className={
        highlight
          ? "relative isolate rounded-lg border border-primary/40 bg-background p-4"
          : "rounded-lg border bg-background p-4"
      }
    >
      {highlight && (
        <div
          aria-hidden
          data-gateway-glow
          className="pointer-events-none absolute -inset-px -z-10 rounded-lg opacity-40 shadow-[0_0_32px_-4px_var(--brand)]"
        />
      )}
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
    <div className="flex h-16 items-center justify-center md:h-auto" aria-hidden>
      <div className="relative flex h-px w-16 rotate-90 items-center md:rotate-0">
        <div className="absolute inset-0 bg-gradient-to-r from-border via-primary/50 to-border" />
        <span
          data-packet
          className="absolute size-2 -translate-x-1/2 rounded-full bg-primary opacity-0 shadow-[0_0_10px_2px_var(--brand)]"
        />
        <span
          data-packet
          className="absolute size-1.5 -translate-x-1/2 rounded-full bg-chart-2 opacity-0 shadow-[0_0_8px_1px_var(--chart-2)]"
        />
        <ArrowRight className="absolute -right-2 size-4 text-primary/70" />
      </div>
    </div>
  );
}

function SplitWords({ text, className }: { text: string; className?: string }) {
  const words = text.split(" ");
  return words.map((word, i) => (
    <span key={`${word}-${i}`} className="inline-block overflow-hidden pb-[0.12em] align-bottom">
      <span data-hero-word className={`inline-block ${className ?? ""}`}>
        {word}
      </span>
      {i < words.length - 1 && "\u00a0"}
    </span>
  ));
}

function IntegrationRow({ names, reverse = false }: { names: string[]; reverse?: boolean }) {
  const items = (hidden: boolean) =>
    names.map((name) => (
      <li
        key={`${name}-${hidden}`}
        className="mr-2 flex shrink-0 items-center gap-3 rounded-lg border bg-card px-3 py-2.5"
      >
        <Monogram name={name} />
        <span className="text-sm whitespace-nowrap">{name}</span>
      </li>
    ));
  return (
    <div className="marquee-track" data-direction={reverse ? "reverse" : undefined}>
      <ul className="flex">{items(false)}</ul>
      {/* Duplicate set makes the loop seamless; hidden from assistive tech. */}
      <ul className="flex" aria-hidden="true">
        {items(true)}
      </ul>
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
