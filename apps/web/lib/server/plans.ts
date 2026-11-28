import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";
import type { Plan } from "@/lib/api/types";
import { API_INTERNAL_URL } from "@/lib/site";

class PlansUnavailableError extends Error {}

/**
 * Cached for 5 minutes, but only on success: a thrown error is never cached,
 * so an outage self-heals on the next request instead of being pinned.
 */
async function fetchPublicPlans(): Promise<Plan[]> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 300, expire: 3600 });
  cacheTag("plans");
  const res = await fetch(`${API_INTERNAL_URL}/api/v1/plans`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new PlansUnavailableError(`plans request failed: ${res.status}`);
  const plans = (await res.json()) as Plan[];
  if (!Array.isArray(plans)) throw new PlansUnavailableError("unexpected plans payload");
  return plans.filter((p) => p.is_public).sort((a, b) => a.sort_order - b.sort_order);
}

/**
 * Public plans for the landing page, resolved at request time.
 *
 * `connection()` keeps this out of the build-time prerender, so a deployment
 * built without a reachable API never ships a baked-in "unavailable" state.
 * The rest of the landing page stays in the static shell; pricing streams in
 * behind its Suspense skeleton. Returns `null` when the API is unreachable.
 */
export async function getPublicPlans(): Promise<Plan[] | null> {
  await connection();
  try {
    return await fetchPublicPlans();
  } catch {
    return null;
  }
}
