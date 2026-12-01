/**
 * Types mirroring docs/API.md (v1). Keep in sync with the backend contract.
 */

export type ISODate = string;

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export interface FieldErrorDetail {
  loc: (string | number)[];
  msg: string;
}

export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  code?: string;
  errors?: FieldErrorDetail[];
}

// ---------------------------------------------------------------- Platform

export type ModuleKey =
  | "overview"
  | "assistant"
  | "applications"
  | "mcp_marketplace"
  | "mcp_servers"
  | "agents"
  | "workflows"
  | "search"
  | "tasks"
  | "calendar"
  | "knowledge"
  | "activity"
  | "executions"
  | "analytics"
  | "team"
  | "settings"
  | "billing"
  | "help";

export interface ModuleInfo {
  key: ModuleKey;
  status: "available" | "planned";
  phase?: number;
}

export interface OAuthProviderInfo {
  id: string;
  name: string;
}

export interface Meta {
  name: string;
  version: string;
  environment: string;
  features: {
    email_verification_required: boolean;
    oauth_providers: OAuthProviderInfo[];
    registration_open: boolean;
  assistant_enabled?: boolean;
    /** "mock": emails are caught by the local Mailpit inbox; "real": delivered to the recipient. */
    email_delivery?: "mock" | "real";
    mock_inbox_url?: string | null;
  };
  modules: ModuleInfo[];
}

export type PlanLimitKey =
  | "workspaces"
  | "members_per_workspace"
  | "mcp_servers"
  | "connected_apps"
  | "ai_credits_monthly"
  | "workflow_runs_monthly"
  | "tool_executions_daily";

export type PlanLimits = Partial<Record<PlanLimitKey, number | null>> & Record<string, number | null | undefined>;

export interface Plan {
  key: string;
  name: string;
  description: string;
  price_monthly_cents: number;
  currency: string;
  is_public: boolean;
  sort_order: number;
  limits: PlanLimits;
  features: string[];
}

export interface HealthStatus {
  status: string;
  checks?: Record<string, string>;
}

// ---------------------------------------------------------------- Auth / users

export interface User {
  id: string;
  email: string;
  full_name: string;
  avatar_url: string | null;
  email_verified: boolean;
  timezone: string;
  locale: string;
  is_platform_admin: boolean;
  has_password: boolean;
  oauth_providers: string[];
  created_at: ISODate;
}

export type RegisterResponse =
  | { status: "verification_required" }
  | { status: "authenticated"; user: User };

export interface UserResponse {
  user: User;
}

export interface SessionInfo {
  id: string;
  created_at: ISODate;
  last_used_at: ISODate | null;
  ip_address: string | null;
  user_agent: string | null;
  current: boolean;
}

// ---------------------------------------------------------------- Workspaces

export type Role = "owner" | "admin" | "member" | "viewer";
export type InvitableRole = Exclude<Role, "owner">;

export type Permission =
  | "workspace.read"
  | "workspace.update"
  | "workspace.delete"
  | "members.read"
  | "members.invite"
  | "members.manage"
  | "integrations.read"
  | "integrations.connect"
  | "integrations.manage"
  | "agents.create"
  | "workflows.create"
  | "mcp.read"
  | "mcp.manage"
  | "mcp.execute"
  | "mcp.approve"
  | "audit.read"
  | "billing.read"
  | "billing.manage";

export interface PlanRef {
  key: string;
  name: string;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  type: "personal" | "team";
  role: Role;
  plan: PlanRef;
  member_count: number;
  created_at: ISODate;
}

export interface WorkspaceDetail extends Workspace {
  permissions: Permission[];
  limits: PlanLimits;
  features: string[];
  usage: Record<string, number>;
}

export interface Member {
  user_id: string;
  email: string;
  full_name: string;
  avatar_url: string | null;
  role: Role;
  joined_at: ISODate;
}

export interface UserRef {
  id: string;
  email?: string;
  full_name: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: InvitableRole;
  invited_by: UserRef | string | null;
  expires_at: ISODate;
  created_at: ISODate;
}

export interface InvitationPreview {
  workspace_name: string;
  inviter_name: string;
  email: string;
  role: InvitableRole;
  expires_at: ISODate;
}

export interface AuditLog {
  id: string;
  action: string;
  actor: { id: string; email: string; full_name: string } | null;
  actor_type: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: ISODate;
}

export interface Overview {
  mcp: {
    servers: number;
    healthy: number;
    unhealthy: number;
    tools_total: number;
    tools_enabled: number;
    tools_needing_review: number;
  };
  executions: { last_24h: number; failed_24h: number; pending_approvals: number };
  apps: { connected: number; mine: number; mine_expired: number };
  recent_executions: Execution[];
  recent_activity: AuditLog[];
  members: number;
  plan: PlanRef;
  usage: { tool_executions_today: number } & Record<string, number>;
}

// ---------------------------------------------------------------- Catalog

export type IntegrationCategory =
  | "communication"
  | "developer"
  | "productivity"
  | "marketing"
  | "data"
  | "business"
  | "custom";

export type IntegrationStatus = "available" | "requires_approval" | "in_development" | "unsupported";

export interface CatalogItem {
  key: string;
  name: string;
  description: string;
  category: IntegrationCategory;
  auth_type: string;
  capabilities: string[];
  status: IntegrationStatus;
  status_note: string | null;
  docs_url: string | null;
  connect_via: "native" | "mcp";
  /** One of the priority apps, listed first. */
  priority: boolean;
  /** Implemented natively and configured on this server: a Connect button works. */
  connectable: boolean;
  /** For platform admins: what to configure when a native connector isn't set up. */
  setup_hint: string | null;
}

// ---------------------------------------------------------------- App connections

export type ConnectionStatus = "active" | "expired" | "error";

export interface Connection {
  id: string;
  connector_key: string;
  connector_name: string;
  slug: string;
  account_label: string;
  scopes: string[];
  status: ConnectionStatus;
  last_error: string | null;
  last_used_at: ISODate | null;
  created_at: ISODate;
  owner: { id: string; email: string; full_name: string } | null;
  is_mine: boolean;
  tool_count: number;
  enabled_tool_count: number;
}

// ---------------------------------------------------------------- AI assistant

export interface AssistantTool {
  name: string;
  title: string;
  source: string;
  needs_approval: boolean;
}

export interface AssistantStatus {
  enabled: boolean;
  model: string;
  credits_used: number;
  credits_limit: number | null;
  tools: AssistantTool[];
}

export type ConversationStatus = "idle" | "running" | "awaiting_approval";

export interface Conversation {
  id: string;
  title: string;
  status: ConversationStatus;
  created_at: ISODate;
  updated_at: ISODate;
}

export interface ChatPart {
  type: "text" | "tool_call";
  text?: string | null;
  tool_use_id?: string | null;
  name?: string | null;
  title?: string | null;
  source?: string | null;
  arguments?: unknown;
  status?: string | null;
  error?: string | null;
  execution?: Execution | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  parts: ChatPart[];
  created_at: ISODate;
}

export interface ConversationDetail extends Conversation {
  messages: ChatMessage[];
}

// ---------------------------------------------------------------- AI agents

export type AgentApprovalMode = "policy" | "always" | "read_only";
export type AgentVisibility = "private" | "workspace";

export interface AgentToolOption {
  key: string;
  title: string;
  app: string;
  description: string;
  read_only: boolean;
  needs_approval: boolean;
}

export interface AgentInput {
  name: string;
  description: string;
  instructions: string;
  tools: string[];
  approval_mode: AgentApprovalMode;
  max_steps: number;
  visibility: AgentVisibility;
}

export interface Agent extends AgentInput {
  id: string;
  created_by: { id: string; email: string; full_name: string } | null;
  is_mine: boolean;
  can_edit: boolean;
  missing_tools: string[];
  run_count: number;
  last_run_at: ISODate | null;
  created_at: ISODate;
  updated_at: ISODate;
}

export interface ConnectionTestResult {
  ok: boolean;
  connection: Connection;
  error: McpErrorInfo | null;
}

// ---------------------------------------------------------------- MCP

export type McpTransport = "streamable_http" | "sse";
export type McpAuthType = "none" | "bearer" | "api_key";
export type McpServerStatus = "unknown" | "healthy" | "degraded" | "unhealthy" | "disconnected";

export interface McpCapabilitiesToggle {
  tools: boolean;
  resources: boolean;
  prompts: boolean;
}

export interface McpServer {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  url: string;
  transport: McpTransport;
  auth_type: McpAuthType | "oauth";
  has_credential: boolean;
  credential_hint: string | null;
  custom_header_names: string[];
  timeout_seconds: number;
  enabled: boolean;
  enabled_capabilities: McpCapabilitiesToggle;
  status: McpServerStatus;
  last_checked_at: ISODate | null;
  last_error: string | null;
  consecutive_failures: number;
  protocol_version: string | null;
  server_info: { name?: string; version?: string; [k: string]: unknown } | null;
  capabilities: Record<string, unknown> | null;
  tool_count: number;
  enabled_tool_count: number;
  tools_needing_review: number;
  created_at: ISODate;
  updated_at: ISODate;
}

export type McpAuthInput =
  | { type: "none" }
  | { type: "bearer"; token: string }
  | { type: "api_key"; header_name: string; api_key: string };

export interface McpServerInput {
  name: string;
  description?: string | null;
  url: string;
  transport: McpTransport;
  auth?: McpAuthInput;
  custom_headers?: Record<string, string>;
  timeout_seconds?: number;
  enabled_capabilities?: McpCapabilitiesToggle;
}

export type McpServerPatch = Partial<McpServerInput>;

export interface McpErrorInfo {
  code: string;
  message: string;
}

export interface TestResult {
  ok: boolean;
  latency_ms: number | null;
  protocol_version: string | null;
  server_info: { name?: string; version?: string; [k: string]: unknown } | null;
  capabilities: Record<string, unknown> | null;
  error: McpErrorInfo | null;
}

export type ToolPolicy = "allow" | "require_approval" | "deny";
export type ReviewState = "new" | "approved" | "changed";

export interface ToolAnnotations {
  read_only_hint?: boolean | null;
  destructive_hint?: boolean | null;
  idempotent_hint?: boolean | null;
  open_world_hint?: boolean | null;
}

export interface ToolDefinitionSnapshot {
  title?: string | null;
  description?: string | null;
  input_schema?: JsonSchema | null;
  output_schema?: JsonSchema | null;
  annotations?: ToolAnnotations | null;
  [k: string]: unknown;
}

export interface McpTool {
  id: string;
  /** Set for tools from a custom MCP server… */
  server_id: string | null;
  /** …or for actions of a native app connection. */
  connection_id?: string | null;
  server_name: string;
  name: string;
  qualified_name: string;
  title: string | null;
  description: string | null;
  input_schema: JsonSchema | null;
  output_schema: JsonSchema | null;
  annotations: ToolAnnotations | null;
  enabled: boolean;
  policy: ToolPolicy;
  review_state: ReviewState;
  previous_definition: ToolDefinitionSnapshot | null;
  is_available: boolean;
  definition_hash: string;
  first_seen_at: ISODate;
  last_seen_at: ISODate;
  updated_at: ISODate;
}

export interface ToolPatch {
  enabled?: boolean;
  policy?: ToolPolicy;
  acknowledge_change?: boolean;
}

export interface DiscoveryResult {
  added: number;
  updated: number;
  removed: number;
  changed_requiring_review: number;
  /** Not in docs/API.md yet: tools the gateway refused to register (e.g. invalid schema). */
  rejected?: { name?: string; reason?: string; [k: string]: unknown }[];
  tools: McpTool[];
  resources_count: number;
  prompts_count: number;
}

export interface McpResource {
  uri: string;
  name: string | null;
  title: string | null;
  description: string | null;
  mime_type: string | null;
}

export interface McpPrompt {
  name: string;
  title: string | null;
  description: string | null;
  arguments: { name: string; description: string | null; required: boolean | null }[];
}

export type ExecutionStatus = "pending_approval" | "running" | "succeeded" | "failed" | "rejected";
export type ExecutionSource = "manual" | "assistant" | "agent" | "workflow";

export interface ToolContentItem {
  type: string;
  text?: string;
  mimeType?: string;
  mime_type?: string;
  data?: string;
  [k: string]: unknown;
}

export interface Execution {
  id: string;
  server_id: string | null;
  connection_id?: string | null;
  server_name: string;
  tool_id: string | null;
  tool_name: string;
  qualified_name: string;
  status: ExecutionStatus;
  source: ExecutionSource;
  arguments: Record<string, unknown> | null;
  result: {
    is_error: boolean;
    content: ToolContentItem[];
    structured_content: unknown;
    truncated: boolean;
  } | null;
  error: McpErrorInfo | null;
  requested_by: { id: string; full_name: string } | null;
  approved_by: { id: string; full_name: string } | null;
  duration_ms: number | null;
  created_at: ISODate;
  started_at: ISODate | null;
  finished_at: ISODate | null;
}

// ---------------------------------------------------------------- JSON Schema (subset)

export interface JsonSchema {
  type?: string | string[];
  title?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  items?: JsonSchema | JsonSchema[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: string;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  [k: string]: unknown;
}

// ---------------------------------------------------------------- Workflow automation (docs/WORKFLOWS.md)

export type WorkflowNodeType =
  | "trigger"
  | "tool"
  | "ai"
  | "condition"
  | "filter"
  | "transform"
  | "http"
  | "delay"
  | "approval"
  | "notify"
  | "output";

export type TriggerKind = "manual" | "schedule" | "webhook";

export type WorkflowSchedule =
  | { mode: "interval"; every_minutes: number }
  | { mode: "daily"; time: string; weekdays?: number[]; timezone: string };

export type ConditionOperator =
  | "equals"
  | "not_equals"
  | "contains"
  | "not_contains"
  | "greater_than"
  | "less_than"
  | "is_empty"
  | "is_not_empty"
  | "is_true"
  | "is_false";

export interface WorkflowRetry {
  max_attempts?: number;
  backoff_seconds?: number;
}

/** Node config is type-specific (see docs/WORKFLOWS.md); kept loose so unknown keys round-trip. */
export type WorkflowNodeConfig = Record<string, unknown>;

export interface WorkflowNode {
  id: string;
  type: WorkflowNodeType;
  position: { x: number; y: number };
  label?: string;
  config: WorkflowNodeConfig;
  retry?: WorkflowRetry;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  source_handle: "true" | "false" | null;
}

export interface WorkflowGraph {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface WorkflowIssue {
  node_id: string | null;
  field: string | null;
  message: string;
}

export type WorkflowRunStatus = "queued" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";
export type WorkflowStepStatus = "running" | "waiting" | "succeeded" | "failed" | "skipped" | "cancelled";

export interface WorkflowSummary {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  trigger_kind: TriggerKind;
  trigger_summary: string;
  next_run_at: ISODate | null;
  version: number;
  valid: boolean;
  last_run: { id: string; status: WorkflowRunStatus; created_at: ISODate } | null;
  run_count: number;
  /** e.g. a scheduled run skipped because the plan limit is used up. */
  last_error?: string | null;
  created_at: ISODate;
  updated_at: ISODate;
}

export interface WorkflowDetail extends WorkflowSummary {
  graph: WorkflowGraph;
  issues: WorkflowIssue[];
  webhook_url: string | null;
}

export interface WorkflowTemplate {
  key: string;
  name: string;
  description: string;
  apps: string[];
  graph: WorkflowGraph;
}

export interface WorkflowToolOption extends AgentToolOption {
  input_schema?: JsonSchema;
}

export interface WorkflowVersion {
  version: number;
  created_at: ISODate;
  created_by: { id: string; full_name?: string | null; email?: string | null } | null;
  node_count: number;
}

export interface WorkflowExport {
  format: "omnidesk.workflow/v1";
  name: string;
  description: string;
  graph: WorkflowGraph;
}

export interface WorkflowRun {
  id: string;
  workflow_id: string;
  workflow_name: string;
  version: number;
  status: WorkflowRunStatus;
  trigger: TriggerKind;
  input: unknown;
  output: unknown;
  error: { code: string; message: string; node_id?: string | null } | null;
  created_at: ISODate;
  started_at: ISODate | null;
  finished_at: ISODate | null;
}

export interface WorkflowStep {
  id: string;
  node_id: string;
  node_type: WorkflowNodeType;
  status: WorkflowStepStatus;
  attempt: number;
  input: unknown;
  output: unknown;
  error: { code: string; message: string } | null;
  /** "retry": failed with a temporary error; runs again at resume_at (attempt = next attempt). */
  waiting_for: "approval" | "action_approval" | "delay" | "retry" | null;
  resume_at: ISODate | null;
  execution: Execution | null;
  started_at: ISODate | null;
  finished_at: ISODate | null;
}

export interface WorkflowRunDetail extends WorkflowRun {
  graph: WorkflowGraph;
  steps: WorkflowStep[];
}

export interface WorkflowCreateInput {
  name: string;
  description?: string;
  graph?: WorkflowGraph;
  template_key?: string;
}

export interface WorkflowPatch {
  name?: string;
  description?: string;
  graph?: WorkflowGraph;
  enabled?: boolean;
}

// ---------------------------------------------------------------- MCP Marketplace (docs/MARKETPLACE.md)

export type MarketplaceCategory = "developer" | "docs" | "search" | "data" | "productivity" | "business" | "other";
export type MarketplaceAuthType = "none" | "bearer" | "api_key" | "oauth";
export type MarketplaceVerificationStatus = "verified" | "auth_required" | "failed" | "unverified";

export interface MarketplaceVerification {
  status: MarketplaceVerificationStatus;
  checked_at: ISODate | null;
  protocol_version: string | null;
  server_info: { name?: string; version?: string; [k: string]: unknown } | null;
  tools: { name: string; description?: string | null }[];
  error: string | null;
}

export interface MarketplaceListing {
  id: string;
  slug: string;
  name: string;
  publisher: string;
  description: string;
  category: MarketplaceCategory;
  tags: string[];
  url: string;
  transport: McpTransport;
  auth_type: MarketplaceAuthType;
  auth_header_name: string | null;
  auth_help: string | null;
  docs_url: string | null;
  source: "curated" | "admin";
  published: boolean;
  verification: MarketplaceVerification;
  installable: boolean;
  installed_server_id: string | null;
}

export interface MarketplaceInstallInput {
  credential?: string;
  name?: string;
}

export interface MarketplaceInstallResult {
  server: McpServer;
  discovery: DiscoveryResult | null;
  discovery_error: { code: string; message: string } | null;
}

/** Body of POST /admin/marketplace (all fields optional on PATCH). */
export interface MarketplaceListingInput {
  slug: string;
  name: string;
  publisher: string;
  description: string;
  category: MarketplaceCategory;
  tags?: string[];
  url: string;
  transport: McpTransport;
  auth_type: MarketplaceAuthType;
  auth_header_name?: string | null;
  auth_help?: string | null;
  docs_url?: string | null;
  published?: boolean;
}
