import { api } from "./client";
import type {
  AuditLog,
  CatalogItem,
  DiscoveryResult,
  Execution,
  ExecutionStatus,
  Invitation,
  InvitationPreview,
  InvitableRole,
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
