"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isApiError } from "@/lib/api/client";
import { marketplaceAdminApi, marketplaceApi } from "@/lib/api/endpoints";
import type { MarketplaceInstallInput, MarketplaceListing, MarketplaceListingInput } from "@/lib/api/types";
import { qk } from "@/lib/queries";

export const marketplaceKeys = {
  all: (wsId: string) => ["workspace", wsId, "marketplace"] as const,
  list: (wsId: string, category: string, q: string) => ["workspace", wsId, "marketplace", category, q] as const,
  admin: ["admin", "marketplace"] as const,
};

const noRetryOn4xx = (failureCount: number, error: unknown) => {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
};

export function useMarketplace(wsId: string, category: string, q: string) {
  return useQuery({
    queryKey: marketplaceKeys.list(wsId, category, q),
    queryFn: () => marketplaceApi.list(wsId, { category, q }),
    enabled: Boolean(wsId),
    placeholderData: keepPreviousData,
    retry: noRetryOn4xx,
  });
}

export function useInstallListing(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, ...body }: MarketplaceInstallInput & { slug: string }) =>
      marketplaceApi.install(wsId, slug, body),
    onSuccess: (result) => {
      qc.setQueryData(qk.server(wsId, result.server.id), result.server);
      return Promise.all([
        qc.invalidateQueries({ queryKey: marketplaceKeys.all(wsId) }),
        qc.invalidateQueries({ queryKey: qk.servers(wsId) }),
        qc.invalidateQueries({ queryKey: qk.workspace(wsId) }),
      ]);
    },
  });
}

// ---------------------------------------------------------------- platform admin

export function useAdminListings(enabled: boolean) {
  return useQuery({
    queryKey: marketplaceKeys.admin,
    queryFn: marketplaceAdminApi.list,
    enabled,
    retry: noRetryOn4xx,
  });
}

function useAdminInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: marketplaceKeys.admin }),
      // Workspace listings (published set, verification) may change too.
      qc.invalidateQueries({ predicate: (q) => q.queryKey[2] === "marketplace" }),
    ]);
}

export function useCreateListing() {
  const invalidate = useAdminInvalidate();
  return useMutation({ mutationFn: (body: MarketplaceListingInput) => marketplaceAdminApi.create(body), onSuccess: invalidate });
}

export function useUpdateListing() {
  const invalidate = useAdminInvalidate();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<MarketplaceListingInput> }) =>
      marketplaceAdminApi.update(id, body),
    onSuccess: invalidate,
  });
}

export function useDeleteListing() {
  const invalidate = useAdminInvalidate();
  return useMutation({ mutationFn: (id: string) => marketplaceAdminApi.remove(id), onSuccess: invalidate });
}

export function useVerifyListing() {
  const qc = useQueryClient();
  const invalidate = useAdminInvalidate();
  return useMutation({
    mutationFn: (id: string) => marketplaceAdminApi.verify(id),
    onSuccess: (listing: MarketplaceListing) => {
      qc.setQueryData<MarketplaceListing[]>(marketplaceKeys.admin, (old) =>
        old?.map((l) => (l.id === listing.id ? listing : l)),
      );
      return invalidate();
    },
  });
}
