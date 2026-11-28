import type { Metadata } from "next";
import { BillingPage } from "@/components/billing/billing-page";

export const metadata: Metadata = { title: "Billing & Subscription" };

export default function BillingRoute() {
  return <BillingPage />;
}
