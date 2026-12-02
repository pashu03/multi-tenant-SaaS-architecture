"use client";

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isApiError } from "@/lib/api/client";
import { adminApi } from "@/lib/api/endpoints";
import type { AdminUserStatus } from "@/lib/api/types";

/* Super Admin panel (docs/ADMIN.md). Aggregate metrics and metadata only. */

export const adminKeys = {
  all: ["admin"] as const,
  overview: ["admin", "overview"] as const,
  workspaces: (q: string, plan: string) => ["admin", "workspaces", q, plan] as const,
  workspace: (id: string) => ["admin", "workspace", id] as const,
  diagnostics: (id: string) => ["admin", "workspace", id, "diagnostics"] as const,
  users: (q: string, status: string) => ["admin", "users", q, status] as const,
  audit: ["admin", "audit"] as const,
  grants: ["admin", "support-access"] as const,
};

const PAGE = 25;

const noRetryOn4xx = (failureCount: number, error: unknown) => {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
};

export function useAdminOverview(enabled = true) {
  return useQuery({ queryKey: adminKeys.overview, queryFn: adminApi.overview, enabled, retry: noRetryOn4xx });
}

export function useAdminWorkspaces(q: string, plan: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: adminKeys.workspaces(q, plan),
    queryFn: ({ pageParam }) => adminApi.workspaces({ q, plan, cursor: pageParam, limit: PAGE }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
    enabled,
    retry: noRetryOn4xx,
  });
}

export function useAdminWorkspace(id: string | null) {
  return useQuery({
    queryKey: adminKeys.workspace(id ?? ""),
    queryFn: () => adminApi.workspace(id as string),
    enabled: Boolean(id),
    // A detail sheet should show the current support-grant state every time it opens.
    refetchOnMount: "always",
    retry: noRetryOn4xx,
  });
}

export function useAdminDiagnostics(id: string, enabled: boolean) {
  return useQuery({
    queryKey: adminKeys.diagnostics(id),
    queryFn: () => adminApi.diagnostics(id),
    enabled: Boolean(id) && enabled,
    retry: false,
  });
}

export function useAssignPlan(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { plan_key: string; reason: string }) => adminApi.assignPlan(id, body),
    onSuccess: (detail) => {
      qc.setQueryData(adminKeys.workspace(id), detail);
      void qc.invalidateQueries({ queryKey: ["admin", "workspaces"] });
      void qc.invalidateQueries({ queryKey: adminKeys.overview });
    },
  });
}

export function useRequestSupport(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: string; hours: number }) => adminApi.requestSupport(id, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: adminKeys.workspace(id) });
      void qc.invalidateQueries({ queryKey: adminKeys.grants });
    },
  });
}

export function useAdminUsers(q: string, status: AdminUserStatus | "", enabled = true) {
  return useInfiniteQuery({
    queryKey: adminKeys.users(q, status),
    queryFn: ({ pageParam }) => adminApi.users({ q, status, cursor: pageParam, limit: PAGE }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
    enabled,
    retry: noRetryOn4xx,
  });
}

export function useSetUserActive() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, active, reason }: { id: string; active: boolean; reason: string }) =>
      adminApi.setActive(id, active, reason),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      void qc.invalidateQueries({ queryKey: adminKeys.audit });
      void qc.invalidateQueries({ queryKey: adminKeys.overview });
    },
  });
}

export function useAdminAudit(enabled = true) {
  return useInfiniteQuery({
    queryKey: adminKeys.audit,
    queryFn: ({ pageParam }) => adminApi.audit({ cursor: pageParam, limit: PAGE }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled,
    retry: noRetryOn4xx,
  });
}

export function useMySupportGrants(enabled = true) {
  return useQuery({ queryKey: adminKeys.grants, queryFn: adminApi.mySupportGrants, enabled, retry: noRetryOn4xx });
}
