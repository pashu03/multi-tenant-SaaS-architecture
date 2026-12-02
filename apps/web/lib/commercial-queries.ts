"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isApiError } from "@/lib/api/client";
import { analyticsApi, billingApi, ssoApi, supportAccessApi } from "@/lib/api/endpoints";
import type { AnalyticsDays, SsoConnectionInput } from "@/lib/api/types";
import { qk } from "@/lib/queries";

/* Billing, analytics, support access and SSO for one workspace (docs/BILLING.md, docs/ADMIN.md). */

export const commercialKeys = {
  billing: (wsId: string) => ["workspace", wsId, "billing"] as const,
  invoices: (wsId: string) => ["workspace", wsId, "billing", "invoices"] as const,
  analytics: (wsId: string, days: AnalyticsDays) => ["workspace", wsId, "analytics", days] as const,
  support: (wsId: string) => ["workspace", wsId, "support-access"] as const,
  sso: (wsId: string) => ["workspace", wsId, "sso"] as const,
};

const noRetryOn4xx = (failureCount: number, error: unknown) => {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
};

// ---------------------------------------------------------------- billing

export function useBilling(wsId: string, enabled = true) {
  return useQuery({
    queryKey: commercialKeys.billing(wsId),
    queryFn: () => billingApi.get(wsId),
    enabled: Boolean(wsId) && enabled,
    retry: noRetryOn4xx,
  });
}

export function useInvoices(wsId: string, enabled: boolean) {
  return useQuery({
    queryKey: commercialKeys.invoices(wsId),
    queryFn: () => billingApi.invoices(wsId),
    enabled: Boolean(wsId) && enabled,
    retry: false,
  });
}

function useInvalidateBilling(wsId: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: commercialKeys.billing(wsId) }),
      // The plan also drives limits/features on the workspace detail.
      qc.invalidateQueries({ queryKey: qk.workspace(wsId) }),
    ]);
}

export function useCheckout(wsId: string) {
  const invalidate = useInvalidateBilling(wsId);
  return useMutation({
    mutationFn: (planKey: string) => billingApi.checkout(wsId, planKey),
    onSuccess: (result) => {
      if (result.status === "updated") void invalidate();
    },
  });
}

export function useBillingPortal(wsId: string) {
  return useMutation({ mutationFn: () => billingApi.portal(wsId) });
}

export function useCancelSubscription(wsId: string, cancel: boolean) {
  const qc = useQueryClient();
  const invalidate = useInvalidateBilling(wsId);
  return useMutation({
    mutationFn: () => (cancel ? billingApi.cancel(wsId) : billingApi.resume(wsId)),
    onSuccess: (billing) => {
      qc.setQueryData(commercialKeys.billing(wsId), billing);
      void invalidate();
    },
  });
}

// ---------------------------------------------------------------- analytics

export function useAnalytics(wsId: string, days: AnalyticsDays, enabled = true) {
  return useQuery({
    queryKey: commercialKeys.analytics(wsId, days),
    queryFn: () => analyticsApi.get(wsId, days),
    enabled: Boolean(wsId) && enabled,
    placeholderData: keepPreviousData,
    retry: noRetryOn4xx,
  });
}

// ---------------------------------------------------------------- support access (workspace side)

export function useSupportGrants(wsId: string, enabled = true) {
  return useQuery({
    queryKey: commercialKeys.support(wsId),
    queryFn: () => supportAccessApi.list(wsId),
    enabled: Boolean(wsId) && enabled,
    retry: noRetryOn4xx,
  });
}

export function useDecideSupportGrant(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: "approve" | "deny" | "revoke" }) =>
      supportAccessApi.decide(wsId, id, action),
    onSettled: () => qc.invalidateQueries({ queryKey: commercialKeys.support(wsId) }),
  });
}

// ---------------------------------------------------------------- SSO

export function useSso(wsId: string, enabled = true) {
  return useQuery({
    queryKey: commercialKeys.sso(wsId),
    queryFn: () => ssoApi.get(wsId),
    enabled: Boolean(wsId) && enabled,
    retry: noRetryOn4xx,
  });
}

function useInvalidateSso(wsId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: commercialKeys.sso(wsId) });
}

export function useAddDomain(wsId: string) {
  const invalidate = useInvalidateSso(wsId);
  return useMutation({ mutationFn: (domain: string) => ssoApi.addDomain(wsId, domain), onSuccess: invalidate });
}

export function useVerifyDomain(wsId: string) {
  const invalidate = useInvalidateSso(wsId);
  // Refetch on failure too: the server records last_checked_at.
  return useMutation({ mutationFn: (id: string) => ssoApi.verifyDomain(wsId, id), onSettled: invalidate });
}

export function useRemoveDomain(wsId: string) {
  const invalidate = useInvalidateSso(wsId);
  return useMutation({ mutationFn: (id: string) => ssoApi.removeDomain(wsId, id), onSuccess: invalidate });
}

export function useSaveSso(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SsoConnectionInput) => ssoApi.save(wsId, body),
    onSuccess: (settings) => qc.setQueryData(commercialKeys.sso(wsId), settings),
  });
}

export function useRemoveSso(wsId: string) {
  const invalidate = useInvalidateSso(wsId);
  return useMutation({ mutationFn: () => ssoApi.remove(wsId), onSuccess: invalidate });
}
