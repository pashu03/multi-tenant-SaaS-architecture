import type { Metadata } from "next";
import { Suspense } from "react";
import { CardGridSkeleton } from "@/components/common/states";
import { MarketplacePage } from "@/components/marketplace/marketplace-page";

export const metadata: Metadata = { title: "MCP Marketplace" };

export default function MarketplaceRoute() {
  return (
    <Suspense fallback={<CardGridSkeleton count={6} />}>
      <MarketplacePage />
    </Suspense>
  );
}
