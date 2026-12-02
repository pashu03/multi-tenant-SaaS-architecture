import { api, downloadFile, streamEvents, uploadForm, type StreamEvent } from "./client";
import type {
  AdminOverview,
  AdminUser,
  AdminUserStatus,
  AdminWorkspace,
  AdminWorkspaceDetail,
  Analytics,
  AnalyticsDays,
  Billing,
  CheckoutResult,
  Diagnostics,
  Invoice,
  SsoConnectionInput,
  SsoDomain,
  SsoSettings,
  SupportGrant,
  AppNotification,
  AskResult,
  AvailabilityInput,
  AvailabilityResult,
  CalendarCreateResult,
  CalendarEvent,
  CalendarEventInput,
  CalendarEventsResponse,
  CalendarSource,
  MemoryInput,
  MemoryKind,
  MemoryList,
  Memory,
  MemorySuggestion,
  NotificationPreferences,
  Task,
  TaskFilters,
  TaskInput,
  TaskMove,
  TaskSuggestion,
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
  KnowledgeDocument,
  KnowledgeDocumentDetail,
  KnowledgeDocumentOptions,
  KnowledgeSearchResult,
  KnowledgeStatus,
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
  SearchHistoryEntry,
  SessionInfo,
  TestResult,
  ToolPatch,
  UniversalResults,
  UniversalType,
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
  ssoStart: (body: { email: string; redirect_to?: string }) =>
    api<{ url: string }>("/auth/sso/start", { method: "POST", body, skipAuthRefresh: true }),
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

export const knowledgeApi = {
  list: (wsId: string, params: { q?: string; status?: KnowledgeStatus | "" } = {}) =>
    api<KnowledgeDocument[]>(`${ws(wsId)}/knowledge/documents`, { query: params }),
  get: (wsId: string, id: string) => api<KnowledgeDocumentDetail>(`${ws(wsId)}/knowledge/documents/${enc(id)}`),
  upload: (
    wsId: string,
    file: File,
    options: KnowledgeDocumentOptions,
    progress?: { onProgress?: (fraction: number) => void; signal?: AbortSignal },
  ) =>
    uploadForm<KnowledgeDocument>(
      `/api/v1${ws(wsId)}/knowledge/documents`,
      () => {
        const form = new FormData();
        form.set("file", file, file.name);
        if (options.title) form.set("title", options.title);
        form.set("visibility", options.visibility ?? "private");
        form.set("ai_allowed", String(options.ai_allowed ?? true));
        return form;
      },
      progress,
    ),
  importUrl: (wsId: string, body: KnowledgeDocumentOptions & { url: string }) =>
    api<KnowledgeDocument>(`${ws(wsId)}/knowledge/documents/url`, { method: "POST", body }),
  createText: (wsId: string, body: KnowledgeDocumentOptions & { title: string; text: string }) =>
    api<KnowledgeDocument>(`${ws(wsId)}/knowledge/documents/text`, { method: "POST", body }),
  update: (wsId: string, id: string, body: KnowledgeDocumentOptions) =>
    api<KnowledgeDocument>(`${ws(wsId)}/knowledge/documents/${enc(id)}`, { method: "PATCH", body }),
  remove: (wsId: string, id: string) => api<void>(`${ws(wsId)}/knowledge/documents/${enc(id)}`, { method: "DELETE" }),
  download: (wsId: string, id: string, fallbackName: string) =>
    downloadFile(`/api/v1${ws(wsId)}/knowledge/documents/${enc(id)}/download`, fallbackName),
  search: (wsId: string, body: { query: string; limit?: number; document_ids?: string[] }, signal?: AbortSignal) =>
    api<KnowledgeSearchResult>(`${ws(wsId)}/knowledge/search`, { method: "POST", body, signal }),
  ask: (wsId: string, body: { question: string; document_ids?: string[] }) =>
    api<AskResult>(`${ws(wsId)}/knowledge/ask`, { method: "POST", body }),
};

export const searchApi = {
  search: (wsId: string, params: { q: string; types?: UniversalType[]; apps?: boolean }, signal?: AbortSignal) =>
    api<UniversalResults>(`${ws(wsId)}/search`, {
      query: { q: params.q, types: params.types?.length ? params.types.join(",") : undefined, apps: params.apps ? "true" : undefined },
      signal,
    }),
  history: (wsId: string) => api<SearchHistoryEntry[]>(`${ws(wsId)}/search/history`),
  clearHistory: (wsId: string) => api<void>(`${ws(wsId)}/search/history`, { method: "DELETE" }),
};

export const memoryApi = {
  list: (wsId: string) => api<MemoryList>(`${ws(wsId)}/memories`),
  create: (wsId: string, body: MemoryInput) => api<Memory>(`${ws(wsId)}/memories`, { method: "POST", body }),
  update: (wsId: string, id: string, body: { kind?: MemoryKind; content?: string; enabled?: boolean }) =>
    api<Memory>(`${ws(wsId)}/memories/${enc(id)}`, { method: "PATCH", body }),
  remove: (wsId: string, id: string) => api<void>(`${ws(wsId)}/memories/${enc(id)}`, { method: "DELETE" }),
  removeAll: (wsId: string) => api<void>(`${ws(wsId)}/memories`, { method: "DELETE" }),
  settings: (wsId: string, enabled: boolean) =>
    api<{ enabled: boolean }>(`${ws(wsId)}/memories/settings`, { method: "PATCH", body: { enabled } }),
  export: (wsId: string) => downloadFile(`/api/v1${ws(wsId)}/memories/export`, "omnidesk-memories.json"),
  suggest: (wsId: string, conversationId: string) =>
    api<{ suggestions: MemorySuggestion[] }>(`${ws(wsId)}/memories/suggest`, {
      method: "POST",
      body: { conversation_id: conversationId },
    }),
};

export const tasksApi = {
  list: (wsId: string, filters: TaskFilters = {}) => api<Task[]>(`${ws(wsId)}/tasks`, { query: { ...filters } }),
  create: (wsId: string, body: TaskInput) => api<Task>(`${ws(wsId)}/tasks`, { method: "POST", body }),
  update: (wsId: string, id: string, body: Partial<TaskInput>) =>
    api<Task>(`${ws(wsId)}/tasks/${enc(id)}`, { method: "PATCH", body }),
  remove: (wsId: string, id: string) => api<void>(`${ws(wsId)}/tasks/${enc(id)}`, { method: "DELETE" }),
  reorder: (wsId: string, moves: TaskMove[]) =>
    api<Task[]>(`${ws(wsId)}/tasks/reorder`, { method: "POST", body: { moves } }),
  suggest: (wsId: string, text: string) =>
    api<{ suggestions: TaskSuggestion[] }>(`${ws(wsId)}/tasks/suggest`, { method: "POST", body: { text } }),
};

export const calendarApi = {
  events: (wsId: string, params: { start: string; end: string; sources?: CalendarSource[] }) =>
    api<CalendarEventsResponse>(`${ws(wsId)}/calendar/events`, {
      query: { start: params.start, end: params.end, sources: params.sources?.join(",") },
    }),
  create: (wsId: string, body: CalendarEventInput) =>
    api<CalendarCreateResult>(`${ws(wsId)}/calendar/events`, { method: "POST", body }),
  update: (wsId: string, id: string, body: Partial<CalendarEventInput>) =>
    api<{ event: CalendarEvent }>(`${ws(wsId)}/calendar/events/${enc(id)}`, { method: "PATCH", body }),
  remove: (wsId: string, id: string) => api<void>(`${ws(wsId)}/calendar/events/${enc(id)}`, { method: "DELETE" }),
  availability: (wsId: string, body: AvailabilityInput) =>
    api<AvailabilityResult>(`${ws(wsId)}/calendar/availability`, { method: "POST", body }),
};

export const notificationsApi = {
  list: (wsId: string, params: { unread?: boolean; limit?: number; cursor?: string | null } = {}) =>
    api<Page<AppNotification>>(`${ws(wsId)}/notifications`, {
      query: { unread: params.unread ? "true" : undefined, limit: params.limit, cursor: params.cursor },
    }),
  count: (wsId: string) => api<{ unread: number }>(`${ws(wsId)}/notifications/count`),
  markRead: (wsId: string, id: string) => api<void>(`${ws(wsId)}/notifications/${enc(id)}/read`, { method: "POST" }),
  markAllRead: (wsId: string) => api<void>(`${ws(wsId)}/notifications/read-all`, { method: "POST" }),
  remove: (wsId: string, id: string) => api<void>(`${ws(wsId)}/notifications/${enc(id)}`, { method: "DELETE" }),
  preferences: (wsId: string) => api<NotificationPreferences>(`${ws(wsId)}/notifications/preferences`),
  updatePreferences: (wsId: string, body: NotificationPreferences) =>
    api<NotificationPreferences>(`${ws(wsId)}/notifications/preferences`, { method: "PATCH", body }),
};

export const billingApi = {
  get: (wsId: string) => api<Billing>(`${ws(wsId)}/billing`),
  invoices: (wsId: string) => api<Invoice[]>(`${ws(wsId)}/billing/invoices`),
  checkout: (wsId: string, planKey: string) =>
    api<CheckoutResult>(`${ws(wsId)}/billing/checkout`, { method: "POST", body: { plan_key: planKey } }),
  portal: (wsId: string) => api<{ url: string }>(`${ws(wsId)}/billing/portal`, { method: "POST" }),
  cancel: (wsId: string) => api<Billing>(`${ws(wsId)}/billing/cancel`, { method: "POST" }),
  resume: (wsId: string) => api<Billing>(`${ws(wsId)}/billing/resume`, { method: "POST" }),
};

export const analyticsApi = {
  get: (wsId: string, days: AnalyticsDays) => api<Analytics>(`${ws(wsId)}/analytics`, { query: { days } }),
};

export const supportAccessApi = {
  list: (wsId: string) => api<SupportGrant[]>(`${ws(wsId)}/support-access`),
  decide: (wsId: string, grantId: string, action: "approve" | "deny" | "revoke") =>
    api<SupportGrant>(`${ws(wsId)}/support-access/${enc(grantId)}/${action}`, { method: "POST" }),
};

export const ssoApi = {
  get: (wsId: string) => api<SsoSettings>(`${ws(wsId)}/sso`),
  addDomain: (wsId: string, domain: string) =>
    api<SsoDomain>(`${ws(wsId)}/sso/domains`, { method: "POST", body: { domain } }),
  verifyDomain: (wsId: string, id: string) =>
    api<SsoDomain>(`${ws(wsId)}/sso/domains/${enc(id)}/verify`, { method: "POST" }),
  removeDomain: (wsId: string, id: string) => api<void>(`${ws(wsId)}/sso/domains/${enc(id)}`, { method: "DELETE" }),
  save: (wsId: string, body: SsoConnectionInput) => api<SsoSettings>(`${ws(wsId)}/sso`, { method: "PUT", body }),
  remove: (wsId: string) => api<void>(`${ws(wsId)}/sso`, { method: "DELETE" }),
};

export const adminApi = {
  overview: () => api<AdminOverview>("/admin/overview"),
  workspaces: (params: { q?: string; plan?: string; cursor?: string | null; limit?: number }) =>
    api<Page<AdminWorkspace>>("/admin/workspaces", { query: params }),
  workspace: (id: string) => api<AdminWorkspaceDetail>(`/admin/workspaces/${enc(id)}`),
  assignPlan: (id: string, body: { plan_key: string; reason: string }) =>
    api<AdminWorkspaceDetail>(`/admin/workspaces/${enc(id)}/plan`, { method: "POST", body }),
  requestSupport: (id: string, body: { reason: string; hours: number }) =>
    api<SupportGrant>(`/admin/workspaces/${enc(id)}/support-access`, { method: "POST", body }),
  diagnostics: (id: string) => api<Diagnostics>(`/admin/workspaces/${enc(id)}/diagnostics`),
  users: (params: { q?: string; status?: AdminUserStatus | ""; cursor?: string | null; limit?: number }) =>
    api<Page<AdminUser>>("/admin/users", { query: params }),
  setActive: (id: string, active: boolean, reason: string) =>
    api<AdminUser>(`/admin/users/${enc(id)}/${active ? "reactivate" : "suspend"}`, { method: "POST", body: { reason } }),
  audit: (params: { cursor?: string | null; limit?: number }) => api<Page<AuditLog>>("/admin/audit", { query: params }),
  mySupportGrants: () => api<SupportGrant[]>("/admin/support-access"),
};
