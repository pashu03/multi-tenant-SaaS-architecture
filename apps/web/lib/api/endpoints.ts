import { api, streamEvents, type StreamEvent } from "./client";
import type {
  AuditLog,
  Agent,
  AgentInput,
  AgentToolOption,
  AssistantStatus,
  CatalogItem,
  Conversation,
  ConversationDetail,
  Connection,
  ConnectionTestResult,
  DiscoveryResult,
  Execution,
  ExecutionStatus,
  Invitation,
  InvitationPreview,
  InvitableRole,
  MarketplaceInstallInput,
  MarketplaceInstallResult,
  MarketplaceListing,
  MarketplaceListingInput,
  McpPrompt,
  McpResource,
  McpServer,
  McpServerInput,
  McpServerPatch,
  McpTool,
  Member,
  Meta,
  Overview,
  Page,
  Plan,
  RegisterResponse,
  Role,
  SessionInfo,
  TestResult,
  ToolPatch,
  User,
  UserResponse,
  Workspace,
  WorkspaceDetail,
  WorkflowCreateInput,
  WorkflowDetail,
  WorkflowExport,
  WorkflowPatch,
  WorkflowRun,
  WorkflowRunDetail,
  WorkflowSummary,
  WorkflowTemplate,
  WorkflowToolOption,
  WorkflowVersion,
} from "./types";

const ws = (workspaceId: string) => `/workspaces/${encodeURIComponent(workspaceId)}`;
const enc = encodeURIComponent;

export const platformApi = {
  meta: () => api<Meta>("/meta"),
  plans: () => api<Plan[]>("/plans"),
};

export const authApi = {
  register: (body: { email: string; password: string; full_name: string }) =>
    api<RegisterResponse>("/auth/register", { method: "POST", body }),
  verifyEmail: (token: string) => api<UserResponse>("/auth/verify-email", { method: "POST", body: { token } }),
  resendVerification: (email: string) =>
    api<void>("/auth/resend-verification", { method: "POST", body: { email } }),
  login: (body: { email: string; password: string }) => api<UserResponse>("/auth/login", { method: "POST", body }),
  logout: () => api<void>("/auth/logout", { method: "POST" }),
  forgotPassword: (email: string) => api<void>("/auth/forgot-password", { method: "POST", body: { email } }),
  resetPassword: (body: { token: string; password: string }) =>
    api<void>("/auth/reset-password", { method: "POST", body }),
  oauthAuthorizeUrl: (provider: string, redirectTo: string) =>
    `/api/v1/auth/oauth/${enc(provider)}/authorize?redirect_to=${enc(redirectTo)}`,
};

export const meApi = {
  get: () => api<User>("/me"),
  update: (body: Partial<Pick<User, "full_name" | "timezone" | "locale" | "avatar_url">>) =>
    api<User>("/me", { method: "PATCH", body }),
  changePassword: (body: { current_password?: string; new_password: string }) =>
    api<void>("/me/change-password", { method: "POST", body }),
  sessions: () => api<SessionInfo[]>("/me/sessions"),
  revokeSession: (sessionId: string) => api<void>(`/me/sessions/${enc(sessionId)}`, { method: "DELETE" }),
  deleteAccount: (body: { confirm: "DELETE"; password?: string }) => api<void>("/me", { method: "DELETE", body }),
};

export const workspaceApi = {
  list: () => api<Workspace[]>("/workspaces"),
  create: (name: string) => api<WorkspaceDetail>("/workspaces", { method: "POST", body: { name } }),
  get: (id: string) => api<WorkspaceDetail>(ws(id)),
  update: (id: string, body: { name?: string; slug?: string }) =>
    api<WorkspaceDetail>(ws(id), { method: "PATCH", body }),
  remove: (id: string, confirm: string) => api<void>(ws(id), { method: "DELETE", body: { confirm } }),
  overview: (id: string) => api<Overview>(`${ws(id)}/overview`),
  members: (id: string) => api<Member[]>(`${ws(id)}/members`),
  updateMember: (id: string, userId: string, role: Role) =>
    api<Member>(`${ws(id)}/members/${enc(userId)}`, { method: "PATCH", body: { role } }),
  removeMember: (id: string, userId: string) =>
    api<void>(`${ws(id)}/members/${enc(userId)}`, { method: "DELETE" }),
  invitations: (id: string) => api<Invitation[]>(`${ws(id)}/invitations`),
  invite: (id: string, body: { email: string; role: InvitableRole }) =>
    api<Invitation>(`${ws(id)}/invitations`, { method: "POST", body }),
  revokeInvitation: (id: string, invitationId: string) =>
    api<void>(`${ws(id)}/invitations/${enc(invitationId)}`, { method: "DELETE" }),
  auditLogs: (id: string, params: { limit?: number; cursor?: string | null; action?: string }) =>
    api<Page<AuditLog>>(`${ws(id)}/audit-logs`, { query: params }),
};

export const invitationApi = {
  preview: (token: string) => api<InvitationPreview>(`/invitations/${enc(token)}`),
  accept: (token: string) => api<Workspace>(`/invitations/${enc(token)}/accept`, { method: "POST" }),
};

export const catalogApi = {
  list: (params: { category?: string; q?: string } = {}) =>
    api<CatalogItem[]>("/integrations/catalog", { query: params }),
};

export const assistantApi = {
  status: (wsId: string) => api<AssistantStatus>(`${ws(wsId)}/assistant/status`),
  conversations: (wsId: string) => api<Conversation[]>(`${ws(wsId)}/assistant/conversations`),
  create: (wsId: string) => api<Conversation>(`${ws(wsId)}/assistant/conversations`, { method: "POST" }),
  get: (wsId: string, id: string) => api<ConversationDetail>(`${ws(wsId)}/assistant/conversations/${enc(id)}`),
  rename: (wsId: string, id: string, title: string) =>
    api<Conversation>(`${ws(wsId)}/assistant/conversations/${enc(id)}`, { method: "PATCH", body: { title } }),
  remove: (wsId: string, id: string) =>
    api<void>(`${ws(wsId)}/assistant/conversations/${enc(id)}`, { method: "DELETE" }),
  /** Streams the answer as events: text, tool_call, tool_result, approval_required, error, done. */
  send: (wsId: string, id: string, text: string, onEvent: (e: StreamEvent) => void, signal?: AbortSignal) =>
    streamEvents(`${ws(wsId)}/assistant/conversations/${enc(id)}/messages`, { body: { text }, onEvent, signal }),
  resume: (wsId: string, id: string, onEvent: (e: StreamEvent) => void, signal?: AbortSignal) =>
    streamEvents(`${ws(wsId)}/assistant/conversations/${enc(id)}/continue`, { onEvent, signal }),
};

export const agentsApi = {
  list: (wsId: string) => api<Agent[]>(`${ws(wsId)}/agents`),
  toolOptions: (wsId: string) => api<AgentToolOption[]>(`${ws(wsId)}/agents/tool-options`),
  get: (wsId: string, id: string) => api<Agent>(`${ws(wsId)}/agents/${enc(id)}`),
  create: (wsId: string, body: AgentInput) => api<Agent>(`${ws(wsId)}/agents`, { method: "POST", body }),
  update: (wsId: string, id: string, body: Partial<AgentInput>) =>
    api<Agent>(`${ws(wsId)}/agents/${enc(id)}`, { method: "PATCH", body }),
  remove: (wsId: string, id: string) => api<void>(`${ws(wsId)}/agents/${enc(id)}`, { method: "DELETE" }),
  runs: (wsId: string, id: string) => api<Conversation[]>(`${ws(wsId)}/agents/${enc(id)}/runs`),
  /** Starts a run: the first event is `run {conversation_id}`, then the usual assistant events. */
  run: (wsId: string, id: string, task: string, onEvent: (e: StreamEvent) => void, signal?: AbortSignal) =>
    streamEvents(`${ws(wsId)}/agents/${enc(id)}/runs`, { body: { text: task }, onEvent, signal }),
};

export const connectionsApi = {
  list: (wsId: string) => api<Connection[]>(`${ws(wsId)}/connections`),
  /** Starts OAuth: the API sets a signed state cookie and returns the provider's consent URL. */
  authorize: (wsId: string, connectorKey: string) =>
    api<{ authorization_url: string }>(`${ws(wsId)}/connections/${enc(connectorKey)}/authorize`, { method: "POST" }),
  connectToken: (wsId: string, connectorKey: string, token: string) =>
    api<Connection>(`${ws(wsId)}/connections/${enc(connectorKey)}/token`, { method: "POST", body: { token } }),
  remove: (wsId: string, connectionId: string) =>
    api<void>(`${ws(wsId)}/connections/${enc(connectionId)}`, { method: "DELETE" }),
  test: (wsId: string, connectionId: string) =>
    api<ConnectionTestResult>(`${ws(wsId)}/connections/${enc(connectionId)}/test`, { method: "POST" }),
  tools: (wsId: string, connectionId: string) => api<McpTool[]>(`${ws(wsId)}/connections/${enc(connectionId)}/tools`),
  updateTool: (wsId: string, connectionId: string, toolId: string, body: ToolPatch) =>
    api<McpTool>(`${ws(wsId)}/connections/${enc(connectionId)}/tools/${enc(toolId)}`, { method: "PATCH", body }),
  executeTool: (wsId: string, connectionId: string, toolId: string, args: Record<string, unknown>) =>
    api<Execution>(`${ws(wsId)}/connections/${enc(connectionId)}/tools/${enc(toolId)}/execute`, {
      method: "POST",
      body: { arguments: args },
    }),
};

export interface ExecutionFilters {
  server_id?: string;
  tool_id?: string;
  status?: ExecutionStatus | "";
  limit?: number;
  cursor?: string | null;
}

export const mcpApi = {
  servers: (wsId: string) => api<McpServer[]>(`${ws(wsId)}/mcp/servers`),
  server: (wsId: string, serverId: string) => api<McpServer>(`${ws(wsId)}/mcp/servers/${enc(serverId)}`),
  createServer: (wsId: string, body: McpServerInput) =>
    api<McpServer>(`${ws(wsId)}/mcp/servers`, { method: "POST", body }),
  updateServer: (wsId: string, serverId: string, body: McpServerPatch) =>
    api<McpServer>(`${ws(wsId)}/mcp/servers/${enc(serverId)}`, { method: "PATCH", body }),
  deleteServer: (wsId: string, serverId: string) =>
    api<void>(`${ws(wsId)}/mcp/servers/${enc(serverId)}`, { method: "DELETE" }),
  testServer: (wsId: string, serverId: string) =>
    api<TestResult>(`${ws(wsId)}/mcp/servers/${enc(serverId)}/test`, { method: "POST" }),
  discover: (wsId: string, serverId: string) =>
    api<DiscoveryResult>(`${ws(wsId)}/mcp/servers/${enc(serverId)}/discover`, { method: "POST" }),
  disconnect: (wsId: string, serverId: string) =>
    api<McpServer>(`${ws(wsId)}/mcp/servers/${enc(serverId)}/disconnect`, { method: "POST" }),
  reconnect: (wsId: string, serverId: string) =>
    api<McpServer>(`${ws(wsId)}/mcp/servers/${enc(serverId)}/reconnect`, { method: "POST" }),
  serverTools: (wsId: string, serverId: string) => api<McpTool[]>(`${ws(wsId)}/mcp/servers/${enc(serverId)}/tools`),
  serverResources: (wsId: string, serverId: string) =>
    api<McpResource[]>(`${ws(wsId)}/mcp/servers/${enc(serverId)}/resources`),
  serverPrompts: (wsId: string, serverId: string) =>
    api<McpPrompt[]>(`${ws(wsId)}/mcp/servers/${enc(serverId)}/prompts`),
  tools: (wsId: string) => api<McpTool[]>(`${ws(wsId)}/mcp/tools`),
  updateTool: (wsId: string, toolId: string, body: ToolPatch) =>
    api<McpTool>(`${ws(wsId)}/mcp/tools/${enc(toolId)}`, { method: "PATCH", body }),
  executeTool: (wsId: string, toolId: string, args: Record<string, unknown>) =>
    api<Execution>(`${ws(wsId)}/mcp/tools/${enc(toolId)}/execute`, { method: "POST", body: { arguments: args } }),
  executions: (wsId: string, filters: ExecutionFilters) =>
    api<Page<Execution>>(`${ws(wsId)}/mcp/executions`, { query: { ...filters } }),
  execution: (wsId: string, executionId: string) =>
    api<Execution>(`${ws(wsId)}/mcp/executions/${enc(executionId)}`),
  approve: (wsId: string, executionId: string) =>
    api<Execution>(`${ws(wsId)}/mcp/executions/${enc(executionId)}/approve`, { method: "POST" }),
  reject: (wsId: string, executionId: string) =>
    api<Execution>(`${ws(wsId)}/mcp/executions/${enc(executionId)}/reject`, { method: "POST" }),
};

export const workflowsApi = {
  list: (wsId: string) => api<WorkflowSummary[]>(`${ws(wsId)}/workflows`),
  templates: (wsId: string) => api<WorkflowTemplate[]>(`${ws(wsId)}/workflows/templates`),
  toolOptions: (wsId: string) => api<WorkflowToolOption[]>(`${ws(wsId)}/workflows/tool-options`),
  create: (wsId: string, body: WorkflowCreateInput) =>
    api<WorkflowDetail>(`${ws(wsId)}/workflows`, { method: "POST", body }),
  importDocument: (wsId: string, document: unknown) =>
    api<WorkflowDetail>(`${ws(wsId)}/workflows/import`, { method: "POST", body: { document } }),
  get: (wsId: string, id: string) => api<WorkflowDetail>(`${ws(wsId)}/workflows/${enc(id)}`),
  update: (wsId: string, id: string, body: WorkflowPatch) =>
    api<WorkflowDetail>(`${ws(wsId)}/workflows/${enc(id)}`, { method: "PATCH", body }),
  remove: (wsId: string, id: string) => api<void>(`${ws(wsId)}/workflows/${enc(id)}`, { method: "DELETE" }),
  exportDocument: (wsId: string, id: string) => api<WorkflowExport>(`${ws(wsId)}/workflows/${enc(id)}/export`),
  versions: (wsId: string, id: string) => api<WorkflowVersion[]>(`${ws(wsId)}/workflows/${enc(id)}/versions`),
  restoreVersion: (wsId: string, id: string, version: number) =>
    api<WorkflowDetail>(`${ws(wsId)}/workflows/${enc(id)}/versions/${version}/restore`, { method: "POST" }),
  rotateWebhook: (wsId: string, id: string) =>
    api<WorkflowDetail>(`${ws(wsId)}/workflows/${enc(id)}/webhook/rotate`, { method: "POST" }),
  startRun: (wsId: string, id: string, input?: unknown) =>
    api<WorkflowRun>(`${ws(wsId)}/workflows/${enc(id)}/runs`, {
      method: "POST",
      body: input === undefined ? {} : { input },
    }),
  runs: (wsId: string, id: string, cursor?: string | null) =>
    api<Page<WorkflowRun>>(`${ws(wsId)}/workflows/${enc(id)}/runs`, {
      query: { limit: 25, cursor: cursor ?? undefined },
    }),
  run: (wsId: string, runId: string) => api<WorkflowRunDetail>(`${ws(wsId)}/workflow-runs/${enc(runId)}`),
  cancelRun: (wsId: string, runId: string) =>
    api<WorkflowRun>(`${ws(wsId)}/workflow-runs/${enc(runId)}/cancel`, { method: "POST" }),
  approveStep: (wsId: string, runId: string, stepId: string) =>
    api<WorkflowRunDetail>(`${ws(wsId)}/workflow-runs/${enc(runId)}/steps/${enc(stepId)}/approve`, {
      method: "POST",
    }),
  rejectStep: (wsId: string, runId: string, stepId: string) =>
    api<WorkflowRunDetail>(`${ws(wsId)}/workflow-runs/${enc(runId)}/steps/${enc(stepId)}/reject`, {
      method: "POST",
    }),
};

export const marketplaceApi = {
  list: (wsId: string, params: { q?: string; category?: string } = {}) => {
    const search = new URLSearchParams();
    if (params.q) search.set("q", params.q);
    if (params.category && params.category !== "all") search.set("category", params.category);
    const qs = search.toString();
    return api<MarketplaceListing[]>(`${ws(wsId)}/marketplace${qs ? `?${qs}` : ""}`);
  },
  install: (wsId: string, slug: string, body: MarketplaceInstallInput) =>
    api<MarketplaceInstallResult>(`${ws(wsId)}/marketplace/${enc(slug)}/install`, { method: "POST", body }),
};

/** Platform administrators only (users.is_platform_admin). */
export const marketplaceAdminApi = {
  list: () => api<MarketplaceListing[]>("/admin/marketplace"),
  create: (body: MarketplaceListingInput) => api<MarketplaceListing>("/admin/marketplace", { method: "POST", body }),
  update: (id: string, body: Partial<MarketplaceListingInput>) =>
    api<MarketplaceListing>(`/admin/marketplace/${enc(id)}`, { method: "PATCH", body }),
  remove: (id: string) => api<void>(`/admin/marketplace/${enc(id)}`, { method: "DELETE" }),
  verify: (id: string) => api<MarketplaceListing>(`/admin/marketplace/${enc(id)}/verify`, { method: "POST" }),
};
