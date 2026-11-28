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
  server_id: string;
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
