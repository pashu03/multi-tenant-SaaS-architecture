"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  agentsApi,
  assistantApi,
  catalogApi,
  connectionsApi,
  invitationApi,
  mcpApi,
  meApi,
  platformApi,
  workspaceApi,
  type ExecutionFilters,
} from "@/lib/api/endpoints";
import { isApiError } from "@/lib/api/client";
import type {
  AgentInput,
  Execution,
  InvitableRole,
  McpServerInput,
  McpServerPatch,
  McpTool,
  Role,
  ToolPatch,
  User,
} from "@/lib/api/types";

export const qk = {
  meta: ["meta"] as const,
  plans: ["plans"] as const,
  me: ["me"] as const,
  sessions: ["me", "sessions"] as const,
  workspaces: ["workspaces"] as const,
  workspace: (id: string) => ["workspace", id] as const,
  overview: (id: string) => ["workspace", id, "overview"] as const,
  members: (id: string) => ["workspace", id, "members"] as const,
  invitations: (id: string) => ["workspace", id, "invitations"] as const,
  audit: (id: string, action: string) => ["workspace", id, "audit", action] as const,
  catalog: (category: string, q: string) => ["catalog", category, q] as const,
  invitation: (token: string) => ["invitation", token] as const,
  servers: (id: string) => ["workspace", id, "mcp", "servers"] as const,
  server: (id: string, serverId: string) => ["workspace", id, "mcp", "servers", serverId] as const,
  serverTools: (id: string, serverId: string) => ["workspace", id, "mcp", "servers", serverId, "tools"] as const,
  serverResources: (id: string, serverId: string) =>
    ["workspace", id, "mcp", "servers", serverId, "resources"] as const,
  serverPrompts: (id: string, serverId: string) => ["workspace", id, "mcp", "servers", serverId, "prompts"] as const,
  tools: (id: string) => ["workspace", id, "mcp", "tools"] as const,
  executions: (id: string, filters: Omit<ExecutionFilters, "cursor" | "limit">) =>
    ["workspace", id, "mcp", "executions", filters] as const,
  executionsAll: (id: string) => ["workspace", id, "mcp", "executions"] as const,
  execution: (id: string, executionId: string) => ["workspace", id, "mcp", "execution", executionId] as const,
  connections: (id: string) => ["workspace", id, "connections"] as const,
  assistantStatus: (id: string) => ["workspace", id, "assistant", "status"] as const,
  agents: (id: string) => ["workspace", id, "agents"] as const,
  agent: (id: string, agentId: string) => ["workspace", id, "agents", agentId] as const,
  agentRuns: (id: string, agentId: string) => ["workspace", id, "agents", agentId, "runs"] as const,
  agentToolOptions: (id: string) => ["workspace", id, "agents", "tool-options"] as const,
  workflows: (id: string) => ["workspace", id, "workflows"] as const,
  workflow: (id: string, workflowId: string) => ["workspace", id, "workflows", workflowId] as const,
  workflowTemplates: (id: string) => ["workspace", id, "workflow-templates"] as const,
  workflowToolOptions: (id: string) => ["workspace", id, "workflow-tool-options"] as const,
  workflowVersions: (id: string, workflowId: string) => ["workspace", id, "workflows", workflowId, "versions"] as const,
  workflowRuns: (id: string, workflowId: string) => ["workspace", id, "workflows", workflowId, "runs"] as const,
  workflowRun: (id: string, runId: string) => ["workspace", id, "workflow-runs", runId] as const,
  conversations: (id: string) => ["workspace", id, "assistant", "conversations"] as const,
  conversation: (id: string, conversationId: string) => ["workspace", id, "assistant", "conversation", conversationId] as const,
  connectionTools: (id: string, connectionId: string) => ["workspace", id, "connections", connectionId, "tools"] as const,
};

const noRetryOn4xx = (failureCount: number, error: unknown) => {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
};

// ---------------------------------------------------------------- platform

export function useMeta() {
  return useQuery({ queryKey: qk.meta, queryFn: platformApi.meta, staleTime: 5 * 60_000, retry: noRetryOn4xx });
}

export function usePlans() {
  return useQuery({ queryKey: qk.plans, queryFn: platformApi.plans, staleTime: 5 * 60_000 });
}

// ---------------------------------------------------------------- me

export function useMe(options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: qk.me, queryFn: meApi.get, retry: noRetryOn4xx, staleTime: 60_000, ...options });
}

export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: meApi.update,
    onSuccess: (user: User) => qc.setQueryData(qk.me, user),
  });
}

export function useSessions() {
  return useQuery({ queryKey: qk.sessions, queryFn: meApi.sessions });
}

export function useRevokeSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: meApi.revokeSession,
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.sessions }),
  });
}

// ---------------------------------------------------------------- workspaces

export function useWorkspaces(options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: qk.workspaces, queryFn: workspaceApi.list, retry: noRetryOn4xx, ...options });
}

export function useWorkspace(id: string) {
  return useQuery({
    queryKey: qk.workspace(id),
    queryFn: () => workspaceApi.get(id),
    enabled: Boolean(id),
    retry: noRetryOn4xx,
    staleTime: 30_000,
  });
}

export function useCreateWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => workspaceApi.create(name),
    onSuccess: (detail) => {
      qc.setQueryData(qk.workspace(detail.id), detail);
      return qc.invalidateQueries({ queryKey: qk.workspaces });
    },
  });
}

export function useUpdateWorkspace(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name?: string; slug?: string }) => workspaceApi.update(id, body),
    onSuccess: (detail) => {
      qc.setQueryData(qk.workspace(id), detail);
      return qc.invalidateQueries({ queryKey: qk.workspaces });
    },
  });
}

export function useDeleteWorkspace(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (confirm: string) => workspaceApi.remove(id, confirm),
    onSuccess: () => {
      qc.removeQueries({ queryKey: qk.workspace(id) });
      return qc.invalidateQueries({ queryKey: qk.workspaces });
    },
  });
}

export function useOverview(id: string) {
  return useQuery({
    queryKey: qk.overview(id),
    queryFn: () => workspaceApi.overview(id),
    enabled: Boolean(id),
    refetchInterval: 60_000,
  });
}

export function useMembers(id: string, enabled = true) {
  return useQuery({ queryKey: qk.members(id), queryFn: () => workspaceApi.members(id), enabled });
}

export function useUpdateMember(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) => workspaceApi.updateMember(id, userId, role),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.members(id) }),
  });
}

export function useRemoveMember(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => workspaceApi.removeMember(id, userId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.members(id) });
      qc.invalidateQueries({ queryKey: qk.workspace(id) });
    },
  });
}

export function useInvitations(id: string, enabled: boolean) {
  return useQuery({ queryKey: qk.invitations(id), queryFn: () => workspaceApi.invitations(id), enabled });
}

export function useInvite(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { email: string; role: InvitableRole }) => workspaceApi.invite(id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.invitations(id) }),
  });
}

export function useRevokeInvitation(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (invitationId: string) => workspaceApi.revokeInvitation(id, invitationId),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.invitations(id) }),
  });
}

export function useAuditLogs(id: string, action: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: qk.audit(id, action),
    queryFn: ({ pageParam }) => workspaceApi.auditLogs(id, { limit: 25, cursor: pageParam, action }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled,
  });
}

export function useInvitationPreview(token: string) {
  return useQuery({
    queryKey: qk.invitation(token),
    queryFn: () => invitationApi.preview(token),
    retry: noRetryOn4xx,
  });
}

// ---------------------------------------------------------------- catalog

export function useCatalog(category: string, q: string) {
  return useQuery({
    queryKey: qk.catalog(category, q),
    queryFn: () => catalogApi.list({ category: category === "all" ? undefined : category, q: q || undefined }),
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
}

// ---------------------------------------------------------------- MCP

export function useMcpServers(id: string) {
  return useQuery({ queryKey: qk.servers(id), queryFn: () => mcpApi.servers(id), enabled: Boolean(id) });
}

export function useMcpServer(id: string, serverId: string) {
  return useQuery({
    queryKey: qk.server(id, serverId),
    queryFn: () => mcpApi.server(id, serverId),
    retry: noRetryOn4xx,
  });
}

function invalidateMcp(qc: ReturnType<typeof useQueryClient>, id: string, serverId?: string) {
  qc.invalidateQueries({ queryKey: qk.servers(id), exact: true });
  qc.invalidateQueries({ queryKey: qk.tools(id) });
  qc.invalidateQueries({ queryKey: qk.overview(id) });
  qc.invalidateQueries({ queryKey: qk.workspace(id), exact: true });
  if (serverId) qc.invalidateQueries({ queryKey: qk.server(id, serverId) });
}

export function useCreateServer(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: McpServerInput) => mcpApi.createServer(id, body),
    onSuccess: (server) => {
      qc.setQueryData(qk.server(id, server.id), server);
      invalidateMcp(qc, id);
    },
  });
}

export function useUpdateServer(id: string, serverId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: McpServerPatch) => mcpApi.updateServer(id, serverId, body),
    onSuccess: (server) => {
      qc.setQueryData(qk.server(id, serverId), server);
      invalidateMcp(qc, id);
    },
  });
}

export function useDeleteServer(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (serverId: string) => mcpApi.deleteServer(id, serverId),
    onSuccess: (_data, serverId) => {
      qc.removeQueries({ queryKey: qk.server(id, serverId) });
      invalidateMcp(qc, id);
    },
  });
}

export function useServerAction(id: string, serverId: string) {
  const qc = useQueryClient();
  const done = () => invalidateMcp(qc, id, serverId);
  return {
    test: useMutation({ mutationFn: () => mcpApi.testServer(id, serverId), onSettled: done }),
    discover: useMutation({
      mutationFn: () => mcpApi.discover(id, serverId),
      onSuccess: (result) => qc.setQueryData(qk.serverTools(id, serverId), result.tools),
      onSettled: () => {
        done();
        qc.invalidateQueries({ queryKey: qk.serverResources(id, serverId) });
        qc.invalidateQueries({ queryKey: qk.serverPrompts(id, serverId) });
      },
    }),
    disconnect: useMutation({
      mutationFn: () => mcpApi.disconnect(id, serverId),
      onSuccess: (server) => qc.setQueryData(qk.server(id, serverId), server),
      onSettled: done,
    }),
    reconnect: useMutation({
      mutationFn: () => mcpApi.reconnect(id, serverId),
      onSuccess: (server) => qc.setQueryData(qk.server(id, serverId), server),
      onSettled: done,
    }),
  };
}

export function useServerTools(id: string, serverId: string) {
  return useQuery({ queryKey: qk.serverTools(id, serverId), queryFn: () => mcpApi.serverTools(id, serverId) });
}

export function useServerResources(id: string, serverId: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.serverResources(id, serverId),
    queryFn: () => mcpApi.serverResources(id, serverId),
    enabled,
  });
}

export function useServerPrompts(id: string, serverId: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.serverPrompts(id, serverId),
    queryFn: () => mcpApi.serverPrompts(id, serverId),
    enabled,
  });
}

export function useUpdateTool(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ toolId, patch }: { toolId: string; patch: ToolPatch }) => mcpApi.updateTool(id, toolId, patch),
    onSuccess: (tool: McpTool) => {
      const serverId = tool.server_id ?? undefined; // MCP tools always belong to a server
      if (serverId) {
        qc.setQueryData<McpTool[]>(qk.serverTools(id, serverId), (prev) =>
          prev?.map((t) => (t.id === tool.id ? tool : t)),
        );
      }
      invalidateMcp(qc, id, serverId);
    },
  });
}

export function useExecuteTool(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ toolId, args }: { toolId: string; args: Record<string, unknown> }) =>
      mcpApi.executeTool(id, toolId, args),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.executionsAll(id) });
      qc.invalidateQueries({ queryKey: qk.overview(id) });
    },
  });
}

export function useExecutions(id: string, filters: Omit<ExecutionFilters, "cursor" | "limit">) {
  return useInfiniteQuery({
    queryKey: qk.executions(id, filters),
    queryFn: ({ pageParam }) => mcpApi.executions(id, { ...filters, limit: 25, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled: Boolean(id),
  });
}

export function useExecution(id: string, executionId: string | null, initial?: Execution) {
  return useQuery({
    queryKey: qk.execution(id, executionId ?? "none"),
    queryFn: () => mcpApi.execution(id, executionId as string),
    enabled: Boolean(executionId),
    initialData: initial,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "running") return 2_000;
      // Another admin may approve it — keep the requester's view current.
      if (status === "pending_approval") return 5_000;
      return false;
    },
  });
}

export function useApproval(id: string) {
  const qc = useQueryClient();
  const settle = (execution: Execution) => {
    qc.setQueryData(qk.execution(id, execution.id), execution);
    qc.invalidateQueries({ queryKey: qk.executionsAll(id) });
    qc.invalidateQueries({ queryKey: qk.overview(id) });
  };
  return {
    approve: useMutation({ mutationFn: (executionId: string) => mcpApi.approve(id, executionId), onSuccess: settle }),
    reject: useMutation({ mutationFn: (executionId: string) => mcpApi.reject(id, executionId), onSuccess: settle }),
  };
}

// ---------------------------------------------------------------- App connections

export function useConnections(id: string) {
  return useQuery({ queryKey: qk.connections(id), queryFn: () => connectionsApi.list(id), enabled: Boolean(id) });
}

export function useConnectionTools(id: string, connectionId: string, enabled = true) {
  return useQuery({
    queryKey: qk.connectionTools(id, connectionId),
    queryFn: () => connectionsApi.tools(id, connectionId),
    enabled: enabled && Boolean(connectionId),
  });
}

function invalidateConnections(qc: ReturnType<typeof useQueryClient>, id: string) {
  qc.invalidateQueries({ queryKey: qk.connections(id) });
  qc.invalidateQueries({ queryKey: qk.overview(id) });
}

/** OAuth apps: ask the API for the consent URL, then leave the app to sign in at the provider. */
export function useStartConnect(id: string) {
  return useMutation({
    mutationFn: (connectorKey: string) => connectionsApi.authorize(id, connectorKey),
    onSuccess: ({ authorization_url }) => {
      window.location.assign(authorization_url);
    },
  });
}

export function useConnectWithToken(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ connectorKey, token }: { connectorKey: string; token: string }) =>
      connectionsApi.connectToken(id, connectorKey, token),
    onSuccess: () => invalidateConnections(qc, id),
  });
}

export function useDisconnectApp(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) => connectionsApi.remove(id, connectionId),
    onSuccess: () => invalidateConnections(qc, id),
  });
}

export function useTestConnection(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) => connectionsApi.test(id, connectionId),
    onSuccess: () => invalidateConnections(qc, id),
  });
}

export function useUpdateConnectionTool(id: string, connectionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ toolId, patch }: { toolId: string; patch: ToolPatch }) =>
      connectionsApi.updateTool(id, connectionId, toolId, patch),
    onSuccess: (tool: McpTool) => {
      qc.setQueryData<McpTool[]>(qk.connectionTools(id, connectionId), (prev) =>
        prev?.map((t) => (t.id === tool.id ? tool : t)),
      );
      qc.invalidateQueries({ queryKey: qk.connections(id) });
    },
  });
}

export function useExecuteConnectionTool(id: string, connectionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ toolId, args }: { toolId: string; args: Record<string, unknown> }) =>
      connectionsApi.executeTool(id, connectionId, toolId, args),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.executionsAll(id) });
      qc.invalidateQueries({ queryKey: qk.overview(id) });
      qc.invalidateQueries({ queryKey: qk.connections(id) });
    },
  });
}

// ---------------------------------------------------------------- AI assistant

export function useAssistantStatus(id: string) {
  return useQuery({ queryKey: qk.assistantStatus(id), queryFn: () => assistantApi.status(id), enabled: Boolean(id) });
}

export function useConversations(id: string) {
  return useQuery({ queryKey: qk.conversations(id), queryFn: () => assistantApi.conversations(id), enabled: Boolean(id) });
}

export function useConversation(id: string, conversationId: string | null, enabled = true) {
  return useQuery({
    queryKey: qk.conversation(id, conversationId ?? "none"),
    queryFn: () => assistantApi.get(id, conversationId as string),
    enabled: enabled && Boolean(conversationId),
  });
}

export function useCreateConversation(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => assistantApi.create(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.conversations(id) }),
  });
}

export function useDeleteConversation(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (conversationId: string) => assistantApi.remove(id, conversationId),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.conversations(id) }),
  });
}

// ---------------------------------------------------------------- AI agents

export function useAgents(id: string) {
  return useQuery({ queryKey: qk.agents(id), queryFn: () => agentsApi.list(id), enabled: Boolean(id) });
}

export function useAgent(id: string, agentId: string) {
  return useQuery({ queryKey: qk.agent(id, agentId), queryFn: () => agentsApi.get(id, agentId), enabled: Boolean(agentId) });
}

export function useAgentRuns(id: string, agentId: string) {
  return useQuery({ queryKey: qk.agentRuns(id, agentId), queryFn: () => agentsApi.runs(id, agentId), enabled: Boolean(agentId) });
}

export function useAgentToolOptions(id: string, enabled = true) {
  return useQuery({ queryKey: qk.agentToolOptions(id), queryFn: () => agentsApi.toolOptions(id), enabled });
}

export function useSaveAgent(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, body }: { agentId?: string; body: AgentInput }) =>
      agentId ? agentsApi.update(id, agentId, body) : agentsApi.create(id, body),
    onSuccess: (agent) => {
      qc.setQueryData(qk.agent(id, agent.id), agent);
      qc.invalidateQueries({ queryKey: qk.agents(id), exact: true });
    },
  });
}

export function useDeleteAgent(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) => agentsApi.remove(id, agentId),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.agents(id), exact: true }),
  });
}
