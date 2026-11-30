import type { Metadata } from "next";
import { AgentsPage } from "@/components/agents/agents-page";

export const metadata: Metadata = { title: "AI Agents" };

export default function AgentsRoute() {
  return <AgentsPage />;
}
