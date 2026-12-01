import {
  Activity,
  BarChart3,
  Blocks,
  Bot,
  BookOpen,
  CalendarDays,
  CreditCard,
  History,
  LayoutDashboard,
  LifeBuoy,
  ListTodo,
  type LucideIcon,
  Search,
  Server,
  Settings,
  Sparkles,
  Store,
  Users,
  Workflow,
} from "lucide-react";
import type { Meta, ModuleKey, Permission } from "@/lib/api/types";

export interface ModuleDef {
  key: ModuleKey;
  label: string;
  /** Path segment under /w/[workspaceId]; "" for the overview. */
  segment: string;
  icon: LucideIcon;
  group: "workspace" | "connect" | "automate" | "knowledge" | "monitor" | "manage";
  permission?: Permission;
  /** Fallback roadmap phase, used when /meta doesn't state one. */
  phase: number;
  /** Whether this web build ships a real page for the module. */
  implemented: boolean;
  summary: string;
  planned?: string[];
}

export const MODULES: ModuleDef[] = [
  {
    key: "overview",
    label: "Overview",
    segment: "",
    icon: LayoutDashboard,
    group: "workspace",
    phase: 1,
    implemented: true,
    summary: "Your workspace at a glance.",
  },
  {
    key: "assistant",
    label: "AI Assistant",
    segment: "assistant",
    icon: Sparkles,
    group: "workspace",
    phase: 4,
    implemented: true,
    summary: "A conversational command center that plans and runs actions across your connected tools.",
    planned: [
      "Streaming, multi-turn conversations with your choice of AI provider (bring your own key)",
      "Dynamic selection of the MCP tools you've enabled, with an execution plan you can review",
      "Explicit confirmation before consequential actions such as sending email or changing repositories",
      "Source references and execution summaries for every answer",
    ],
  },
  {
    key: "applications",
    label: "Applications",
    segment: "applications",
    icon: Blocks,
    group: "connect",
    permission: "integrations.read",
    phase: 1,
    implemented: true,
    summary: "Browse integrations and their availability.",
  },
  {
    key: "mcp_marketplace",
    label: "MCP Marketplace",
    segment: "mcp-marketplace",
    icon: Store,
    group: "connect",
    permission: "mcp.read",
    phase: 3,
    implemented: true,
    summary: "A curated directory of verified, public MCP servers you can add in a click.",
    planned: [
      "Reviewed listings with publisher, transport and authentication details",
      "One-click registration into your workspace's MCP gateway",
      "Change notifications when a listed server updates its tools",
    ],
  },
  {
    key: "mcp_servers",
    label: "Custom MCP Servers",
    segment: "mcp-servers",
    icon: Server,
    group: "connect",
    permission: "mcp.read",
    phase: 2,
    implemented: true,
    summary: "Register remote MCP servers, review their tools and control what can run.",
  },
  {
    key: "agents",
    label: "AI Agents",
    segment: "agents",
    icon: Bot,
    group: "automate",
    phase: 5,
    implemented: true,
    summary: "Bounded, permission-controlled agents with their own instructions, tools and limits.",
    planned: [
      "No-code agent builder: instructions, model, tools, knowledge and memory",
      "Step, token, cost and timeout limits enforced by the backend",
      "Approval requirements and scheduled runs with full execution history",
    ],
  },
  {
    key: "workflows",
    label: "Workflow Automation",
    segment: "workflows",
    icon: Workflow,
    group: "automate",
    phase: 5,
    implemented: true,
    summary: "A visual, node-based builder for triggers, MCP tool calls, AI steps and approvals.",
    planned: [
      "Drag-and-drop editor with triggers, conditions, loops, HTTP and human-approval nodes",
      "Durable background execution with retries and idempotency",
      "Versioning, templates, import/export and real-time progress",
    ],
  },
  {
    key: "executions",
    label: "Execution History",
    segment: "executions",
    icon: History,
    group: "automate",
    permission: "mcp.read",
    phase: 2,
    implemented: true,
    summary: "Every tool execution, its arguments, result and approval trail.",
  },
  {
    key: "search",
    label: "Universal Search",
    segment: "search",
    icon: Search,
    group: "knowledge",
    phase: 6,
    implemented: false,
    summary: "Keyword and semantic search across your authorized apps, documents and conversations.",
    planned: [
      "Unified results with source references and filters by app and date",
      "Permission-aware retrieval enforced per document and workspace",
    ],
  },
  {
    key: "knowledge",
    label: "Knowledge Base",
    segment: "knowledge",
    icon: BookOpen,
    group: "knowledge",
    phase: 6,
    implemented: false,
    summary: "Upload documents and connect sources for retrieval-augmented answers.",
    planned: [
      "PDF, Word, CSV/Excel, Markdown and text ingestion",
      "Chunking, embeddings (pgvector) and source attribution",
      "Delete indexed data and embeddings at any time",
    ],
  },
  {
    key: "tasks",
    label: "Tasks",
    segment: "tasks",
    icon: ListTodo,
    group: "knowledge",
    phase: 6,
    implemented: false,
    summary: "Centralized tasks with priorities, due dates and links to records in your apps.",
    planned: ["Kanban and list views", "Reminders and AI-suggested tasks", "Links to external issues and emails"],
  },
  {
    key: "calendar",
    label: "Calendar",
    segment: "calendar",
    icon: CalendarDays,
    group: "knowledge",
    phase: 6,
    implemented: false,
    summary: "Your connected calendars with availability and conflict detection.",
    planned: ["Day, week and month views", "Connected calendar sync", "Availability, conflicts and time zones"],
  },
  {
    key: "activity",
    label: "Activity & Notifications",
    segment: "activity",
    icon: Activity,
    group: "monitor",
    permission: "audit.read",
    phase: 1,
    implemented: true,
    summary: "An append-only audit trail of everything that happens in this workspace.",
  },
  {
    key: "analytics",
    label: "Analytics",
    segment: "analytics",
    icon: BarChart3,
    group: "monitor",
    phase: 7,
    implemented: false,
    summary: "Usage, cost and reliability analytics for tools, agents and workflows.",
    planned: ["AI token consumption and estimated cost", "Execution success rates and latency", "Per-member usage"],
  },
  {
    key: "team",
    label: "Team Workspace",
    segment: "team",
    icon: Users,
    group: "manage",
    permission: "members.read",
    phase: 1,
    implemented: true,
    summary: "Members, roles and invitations.",
  },
  {
    key: "settings",
    label: "Settings",
    segment: "settings",
    icon: Settings,
    group: "manage",
    phase: 1,
    implemented: true,
    summary: "Profile, security, workspace and privacy settings.",
  },
  {
    key: "billing",
    label: "Billing & Subscription",
    segment: "billing",
    icon: CreditCard,
    group: "manage",
    permission: "billing.read",
    phase: 1,
    implemented: true,
    summary: "Your plan, limits and usage.",
  },
  {
    key: "help",
    label: "Help & Documentation",
    segment: "help",
    icon: LifeBuoy,
    group: "manage",
    phase: 1,
    implemented: true,
    summary: "Guides and API reference.",
  },
];

export const GROUP_LABELS: Record<ModuleDef["group"], string> = {
  workspace: "Workspace",
  connect: "Connect",
  automate: "Automate",
  knowledge: "Knowledge & productivity",
  monitor: "Monitor",
  manage: "Manage",
};

export const PLANNED_SEGMENTS = new Set(MODULES.filter((m) => !m.implemented).map((m) => m.segment));

export function moduleBySegment(segment: string) {
  return MODULES.find((m) => m.segment === segment);
}

export function modulePath(workspaceId: string, module: Pick<ModuleDef, "segment">) {
  return module.segment ? `/w/${workspaceId}/${module.segment}` : `/w/${workspaceId}`;
}

export interface ResolvedModule extends ModuleDef {
  status: "available" | "planned";
  resolvedPhase: number;
}

/**
 * Combine the static module list with the server's /meta module statuses.
 * A module is only "available" when the server says so AND this web build has a page for it.
 */
export function resolveModules(
  meta: Meta | undefined,
  permissions: readonly string[] | undefined,
  /** Modules proven available by a working API even if /meta hasn't caught up yet. */
  probedAvailable: ReadonlySet<ModuleKey> = new Set(),
): ResolvedModule[] {
  const serverModules = new Map(meta?.modules.map((m) => [m.key, m]) ?? []);
  return MODULES.filter((m) => !m.permission || !permissions || permissions.includes(m.permission)).map((m) => {
    const server = serverModules.get(m.key);
    const serverAvailable = probedAvailable.has(m.key) || (server ? server.status === "available" : m.implemented);
    return {
      ...m,
      status: serverAvailable && m.implemented ? "available" : "planned",
      resolvedPhase: server?.phase ?? m.phase,
    };
  });
}
