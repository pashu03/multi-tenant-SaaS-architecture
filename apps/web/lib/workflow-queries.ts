"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { mcpApi, workflowsApi } from "@/lib/api/endpoints";
import type {
  WorkflowCreateInput,
  WorkflowDetail,
  WorkflowPatch,
  WorkflowRunDetail,
  WorkflowRunStatus,
} from "@/lib/api/types";
import { qk } from "@/lib/queries";

const ACTIVE: ReadonlySet<string> = new Set<WorkflowRunStatus>(["queued", "running", "waiting"]);

export function isActiveRun(status: string | undefined | null) {
  return status != null && ACTIVE.has(status);
}

export function useWorkflows(id: string, options: { enabled?: boolean; retry?: boolean | number } = {}) {
  return useQuery({
    queryKey: qk.workflows(id),
    queryFn: () => workflowsApi.list(id),
    enabled: Boolean(id) && options.enabled !== false,
    retry: options.retry,
    // Keep "last run" fresh while any listed workflow is running.
    refetchInterval: (query) => (query.state.data?.some((w) => isActiveRun(w.last_run?.status)) ? 3_000 : false),
  });
}

export function useWorkflow(id: string, workflowId: string) {
  return useQuery({
    queryKey: qk.workflow(id, workflowId),
    queryFn: () => workflowsApi.get(id, workflowId),
    enabled: Boolean(id && workflowId),
  });
}

export function useWorkflowTemplates(id: string, enabled = true) {
  return useQuery({
    queryKey: qk.workflowTemplates(id),
    queryFn: () => workflowsApi.templates(id),
    enabled: Boolean(id) && enabled,
    staleTime: 5 * 60_000,
  });
}

export function useWorkflowToolOptions(id: string, enabled = true) {
  return useQuery({
    queryKey: qk.workflowToolOptions(id),
    queryFn: () => workflowsApi.toolOptions(id),
    enabled: Boolean(id) && enabled,
  });
}

export function useWorkflowVersions(id: string, workflowId: string, enabled = true) {
  return useQuery({
    queryKey: qk.workflowVersions(id, workflowId),
    queryFn: () => workflowsApi.versions(id, workflowId),
    enabled: enabled && Boolean(workflowId),
  });
}

export function useWorkflowRuns(id: string, workflowId: string) {
  return useInfiniteQuery({
    queryKey: qk.workflowRuns(id, workflowId),
    queryFn: ({ pageParam }) => workflowsApi.runs(id, workflowId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled: Boolean(workflowId),
    refetchInterval: (query) =>
      query.state.data?.pages.some((p) => p.items.some((r) => isActiveRun(r.status))) ? 2_000 : false,
  });
}

/** Live run view: polls about once a second while the run is queued, running or waiting. */
export function useWorkflowRun(id: string, runId: string | null) {
  return useQuery({
    queryKey: qk.workflowRun(id, runId ?? "none"),
    queryFn: () => workflowsApi.run(id, runId as string),
    enabled: Boolean(runId),
    refetchInterval: (query) => (isActiveRun(query.state.data?.status) ? 1_000 : false),
  });
}

function useSetWorkflow(id: string) {
  const qc = useQueryClient();
  return (workflow: WorkflowDetail) => {
    qc.setQueryData(qk.workflow(id, workflow.id), workflow);
    void qc.invalidateQueries({ queryKey: qk.workflows(id), exact: true });
    void qc.invalidateQueries({ queryKey: qk.workflowVersions(id, workflow.id) });
  };
}

export function useCreateWorkflow(id: string) {
  const setWorkflow = useSetWorkflow(id);
  return useMutation({ mutationFn: (body: WorkflowCreateInput) => workflowsApi.create(id, body), onSuccess: setWorkflow });
}

export function useImportWorkflow(id: string) {
  const setWorkflow = useSetWorkflow(id);
  return useMutation({
    mutationFn: (document: unknown) => workflowsApi.importDocument(id, document),
    onSuccess: setWorkflow,
  });
}

export function useUpdateWorkflow(id: string) {
  const setWorkflow = useSetWorkflow(id);
  return useMutation({
    mutationFn: ({ workflowId, body }: { workflowId: string; body: WorkflowPatch }) =>
      workflowsApi.update(id, workflowId, body),
    onSuccess: setWorkflow,
  });
}

export function useRestoreWorkflowVersion(id: string) {
  const setWorkflow = useSetWorkflow(id);
  return useMutation({
    mutationFn: ({ workflowId, version }: { workflowId: string; version: number }) =>
      workflowsApi.restoreVersion(id, workflowId, version),
    onSuccess: setWorkflow,
  });
}

export function useRotateWebhook(id: string) {
  const setWorkflow = useSetWorkflow(id);
  return useMutation({ mutationFn: (workflowId: string) => workflowsApi.rotateWebhook(id, workflowId), onSuccess: setWorkflow });
}

export function useDeleteWorkflow(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (workflowId: string) => workflowsApi.remove(id, workflowId),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workflows(id), exact: true }),
  });
}

export function useStartWorkflowRun(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ workflowId, input }: { workflowId: string; input?: unknown }) =>
      workflowsApi.startRun(id, workflowId, input),
    onSuccess: (run) => {
      void qc.invalidateQueries({ queryKey: qk.workflowRuns(id, run.workflow_id) });
      void qc.invalidateQueries({ queryKey: qk.workflows(id), exact: true });
    },
  });
}

export function useWorkflowRunActions(id: string, runId: string) {
  const qc = useQueryClient();
  const settleDetail = (detail: WorkflowRunDetail) => {
    qc.setQueryData(qk.workflowRun(id, runId), detail);
    void qc.invalidateQueries({ queryKey: qk.workflowRuns(id, detail.workflow_id) });
  };
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.workflowRun(id, runId) });
    void qc.invalidateQueries({ queryKey: qk.executionsAll(id) });
  };
  return {
    cancel: useMutation({ mutationFn: () => workflowsApi.cancelRun(id, runId), onSuccess: refresh }),
    approveStep: useMutation({
      mutationFn: (stepId: string) => workflowsApi.approveStep(id, runId, stepId),
      onSuccess: settleDetail,
    }),
    rejectStep: useMutation({
      mutationFn: (stepId: string) => workflowsApi.rejectStep(id, runId, stepId),
      onSuccess: settleDetail,
    }),
    approveAction: useMutation({ mutationFn: (executionId: string) => mcpApi.approve(id, executionId), onSuccess: refresh }),
    rejectAction: useMutation({ mutationFn: (executionId: string) => mcpApi.reject(id, executionId), onSuccess: refresh }),
  };
}
