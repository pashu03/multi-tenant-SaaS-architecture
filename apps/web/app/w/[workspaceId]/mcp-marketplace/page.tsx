import type { Metadata } from "next";
import { MarketplacePage } from "@/components/marketplace/marketplace-page";

export const metadata: Metadata = { title: "MCP Marketplace" };

export default function MarketplaceRoute() {
  return <MarketplacePage />;
}
