"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isApiError } from "@/lib/api/client";
import { knowledgeApi, searchApi } from "@/lib/api/endpoints";
import type {
  KnowledgeDocument,
  KnowledgeDocumentOptions,
  KnowledgeStatus,
  UniversalType,
} from "@/lib/api/types";

export const knowledgeKeys = {
  all: (wsId: string) => ["workspace", wsId, "knowledge"] as const,
  documents: (wsId: string, q: string, status: string) => ["workspace", wsId, "knowledge", "documents", q, status] as const,
  document: (wsId: string, id: string) => ["workspace", wsId, "knowledge", "document", id] as const,
  quickSearch: (wsId: string, q: string) => ["workspace", wsId, "knowledge", "quick", q] as const,
  universal: (wsId: string, q: string, types: string, apps: boolean) =>
    ["workspace", wsId, "search", q, types, apps] as const,
  history: (wsId: string) => ["workspace", wsId, "search-history"] as const,
};

const noRetryOn4xx = (failureCount: number, error: unknown) => {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
};

/** Documents visible to the caller. Polls every 2s while any of them is still processing. */
export function useKnowledgeDocuments(wsId: string, q: string, status: KnowledgeStatus | "") {
  return useQuery({
    queryKey: knowledgeKeys.documents(wsId, q, status),
    queryFn: () => knowledgeApi.list(wsId, { q, status }),
    enabled: Boolean(wsId),
    placeholderData: keepPreviousData,
    retry: noRetryOn4xx,
    refetchInterval: (query) =>
      (query.state.data as KnowledgeDocument[] | undefined)?.some((d) => d.status === "processing") ? 2000 : false,
  });
}

/** Ready documents only (for the Ask filter). */
export function useReadyDocuments(wsId: string) {
  return useQuery({
    queryKey: knowledgeKeys.documents(wsId, "", "ready"),
    queryFn: () => knowledgeApi.list(wsId, { status: "ready" }),
    enabled: Boolean(wsId),
    retry: noRetryOn4xx,
  });
}

export function useKnowledgeDocument(wsId: string, id: string | null) {
  return useQuery({
    queryKey: knowledgeKeys.document(wsId, id ?? ""),
    queryFn: () => knowledgeApi.get(wsId, id as string),
    enabled: Boolean(wsId && id),
    retry: noRetryOn4xx,
    refetchInterval: (query) => (query.state.data?.status === "processing" ? 2000 : false),
  });
}

function useInvalidateKnowledge(wsId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: knowledgeKeys.all(wsId) });
}

export function useImportUrl(wsId: string) {
  const invalidate = useInvalidateKnowledge(wsId);
  return useMutation({
    mutationFn: (body: KnowledgeDocumentOptions & { url: string }) => knowledgeApi.importUrl(wsId, body),
    onSuccess: invalidate,
  });
}

export function useCreateTextDocument(wsId: string) {
  const invalidate = useInvalidateKnowledge(wsId);
  return useMutation({
    mutationFn: (body: KnowledgeDocumentOptions & { title: string; text: string }) =>
      knowledgeApi.createText(wsId, body),
    onSuccess: invalidate,
  });
}

export function useUpdateDocument(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: KnowledgeDocumentOptions }) => knowledgeApi.update(wsId, id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: knowledgeKeys.all(wsId) }),
  });
}

export function useDeleteDocument(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => knowledgeApi.remove(wsId, id),
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: knowledgeKeys.document(wsId, id) });
      return qc.invalidateQueries({ queryKey: knowledgeKeys.all(wsId) });
    },
  });
}

export function useAsk(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { question: string; document_ids?: string[] }) => knowledgeApi.ask(wsId, body),
    onSettled: () => qc.invalidateQueries({ queryKey: knowledgeKeys.history(wsId) }),
  });
}

/** Debounced quick knowledge search (command palette). */
export function useKnowledgeQuickSearch(wsId: string, q: string, enabled: boolean) {
  return useQuery({
    queryKey: knowledgeKeys.quickSearch(wsId, q),
    queryFn: ({ signal }) => knowledgeApi.search(wsId, { query: q, limit: 5 }, signal),
    enabled: Boolean(wsId) && enabled && q.length >= 2,
    retry: false,
    staleTime: 30_000,
  });
}

export function useUniversalSearch(wsId: string, q: string, types: UniversalType[], apps: boolean) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: knowledgeKeys.universal(wsId, q, types.join(","), apps),
    queryFn: async ({ signal }) => {
      const result = await searchApi.search(wsId, { q, types, apps }, signal);
      void qc.invalidateQueries({ queryKey: knowledgeKeys.history(wsId) });
      return result;
    },
    enabled: Boolean(wsId) && q.length >= 2,
    placeholderData: keepPreviousData,
    retry: noRetryOn4xx,
    staleTime: 15_000,
  });
}

export function useSearchHistory(wsId: string) {
  return useQuery({
    queryKey: knowledgeKeys.history(wsId),
    queryFn: () => searchApi.history(wsId),
    enabled: Boolean(wsId),
    retry: noRetryOn4xx,
  });
}

export function useClearSearchHistory(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => searchApi.clearHistory(wsId),
    onSuccess: () => qc.setQueryData(knowledgeKeys.history(wsId), []),
  });
}

export function useInvalidateKnowledgeDocs(wsId: string) {
  return useInvalidateKnowledge(wsId);
}
